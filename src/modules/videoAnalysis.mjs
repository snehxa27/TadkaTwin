import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createS3PresignedUrl } from "../aws/sigv4.mjs";
import { stripDbKeys } from "../db/index.mjs";
import { signShortToken } from "../lib/auth.mjs";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError
} from "../lib/errors.mjs";
import { assertValid, parsePagination, validateNumber, validateString } from "../lib/validate.mjs";
import {
  VISION_PROMPT_VERSION,
  createVisionProviderRegistry,
  enforceCertaintyConsistency
} from "../ai/visionProviders.mjs";
import { detectSpeechEngine } from "../ai/speechProvider.mjs";
import { buildRecipeDraftFromAnalysis } from "../intelligence/recipeDraft.mjs";
import { hammingDistance64 } from "../processing/videoProcessor.mjs";

const HEX16_RE = /^[0-9a-f]{16}$/i;
export const DEFAULT_TEMPORAL_HASH_THRESHOLD = 6;
// Hard scene cuts (>30/64 bits) or large time gaps (>8s) cause 2B VLMs to conflate Frame A into Frame B.
export const DEFAULT_TEMPORAL_SCENE_CUT_THRESHOLD = 30;
export const DEFAULT_TEMPORAL_MAX_GAP_SEC = 8;

function hasValidPerceptualHash(frame) {
  return Boolean(frame && typeof frame.perceptualHash === "string" && HEX16_RE.test(frame.perceptualHash));
}

// Use 2-frame temporal comparison only for nearby continuous-shot frames (<=8s gap, 6 < dist <= 30 bits).
export function shouldUseTemporalPair(
  prevFrame,
  currFrame,
  threshold = DEFAULT_TEMPORAL_HASH_THRESHOLD,
  maxSceneCutThreshold = DEFAULT_TEMPORAL_SCENE_CUT_THRESHOLD,
  maxGapSec = DEFAULT_TEMPORAL_MAX_GAP_SEC
) {
  if (!prevFrame || !currFrame) return false;
  if (Number.isFinite(prevFrame.timestampSec) && Number.isFinite(currFrame.timestampSec)) {
    if (Math.abs(currFrame.timestampSec - prevFrame.timestampSec) > maxGapSec) return false;
  }
  if (hasValidPerceptualHash(prevFrame) && hasValidPerceptualHash(currFrame)) {
    const dist = hammingDistance64(prevFrame.perceptualHash, currFrame.perceptualHash);
    return dist > threshold && dist <= maxSceneCutThreshold;
  }
  return true;
}

// Stage 1 (Fast CPU Scan, zero VLM calls): segment extracted frames into scenes and motion classes using aHash64.
export function scanVideoTimeline(frames = []) {
  if (!Array.isArray(frames) || frames.length === 0) {
    return { frameCount: 0, sceneCount: 0, scenes: [], annotatedFrames: [] };
  }
  const annotatedFrames = [];
  const scenes = [];
  let sceneIndex = 0;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const distPrev = i > 0 && hasValidPerceptualHash(frames[i - 1]) && hasValidPerceptualHash(f)
      ? hammingDistance64(frames[i - 1].perceptualHash, f.perceptualHash)
      : 0;
    const distNext = i < frames.length - 1 && hasValidPerceptualHash(f) && hasValidPerceptualHash(frames[i + 1])
      ? hammingDistance64(f.perceptualHash, frames[i + 1].perceptualHash)
      : 0;

    let motionClass = "scene_start";
    if (i > 0) {
      if (distPrev > DEFAULT_TEMPORAL_SCENE_CUT_THRESHOLD) {
        sceneIndex += 1;
        motionClass = "scene_cut";
      } else if (distPrev > DEFAULT_TEMPORAL_HASH_THRESHOLD) {
        motionClass = "active_motion";
      } else {
        motionClass = "static";
      }
    }

    annotatedFrames.push({ index: i, frame: f, sceneIndex, distPrev, distNext, motionClass });
    if (!scenes[sceneIndex]) {
      scenes[sceneIndex] = {
        sceneIndex,
        startIndex: i,
        endIndex: i,
        startTimestampSec: f.timestampSec ?? 0,
        endTimestampSec: f.timestampSec ?? 0,
        frameCount: 1,
        activeMotionFrames: motionClass === "active_motion" ? 1 : 0
      };
    } else {
      scenes[sceneIndex].endIndex = i;
      scenes[sceneIndex].endTimestampSec = f.timestampSec ?? scenes[sceneIndex].endTimestampSec;
      scenes[sceneIndex].frameCount += 1;
      if (motionClass === "active_motion") scenes[sceneIndex].activeMotionFrames += 1;
    }
  }

  return { frameCount: frames.length, sceneCount: scenes.length, scenes, annotatedFrames };
}

// Stage 2 (Important-Frame Selection): spreads picks across distinct scenes & active cooking motion
// with minimum temporal separation so Qwen calls stay bounded (e.g. 6) without leaving blind spots.
export function selectSampleFrames(frames, maxFrames) {
  if (!Array.isArray(frames) || frames.length <= maxFrames) return frames || [];
  if (maxFrames <= 1) return [frames[0]];
  if (maxFrames === 2) return [frames[0], frames[frames.length - 1]];

  const validHashCount = frames.filter(hasValidPerceptualHash).length;
  if (validHashCount < Math.min(frames.length, 3)) {
    const out = [];
    const step = (frames.length - 1) / (maxFrames - 1);
    const seen = new Set();
    for (let i = 0; i < maxFrames; i++) {
      const idx = Math.round(i * step);
      if (!seen.has(idx) && frames[idx]) {
        seen.add(idx);
        out.push(frames[idx]);
      }
    }
    return out;
  }

  const scan = scanVideoTimeline(frames);
  const chosenIndices = [0, frames.length - 1];
  const chosenSet = new Set(chosenIndices);
  const chosenScenes = new Set([scan.annotatedFrames[0].sceneIndex, scan.annotatedFrames[frames.length - 1].sceneIndex]);

  const interiorStart = 1;
  const interiorEnd = frames.length - 2;
  const interiorCount = interiorEnd - interiorStart + 1;
  const needed = maxFrames - 2;
  // Prevent picking adjacent frames back-to-back across bucket boundaries when video has >= 12 frames.
  const minIndexGap = frames.length >= 12 ? Math.max(2, Math.floor(interiorCount / (needed * 2))) : 1;

  for (let b = 0; b < needed; b++) {
    const bStart = interiorStart + Math.floor((b * interiorCount) / needed);
    const bEnd = Math.max(bStart, interiorStart + Math.floor(((b + 1) * interiorCount) / needed) - 1);
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (const enforceGap of [true, false]) {
      for (let i = bStart; i <= bEnd; i++) {
        if (chosenSet.has(i)) continue;
        if (enforceGap && chosenIndices.some((c) => Math.abs(c - i) < minIndexGap)) continue;

        const info = scan.annotatedFrames[i];
        const minDistToSelected = Math.min(
          ...chosenIndices.map((c) =>
            hasValidPerceptualHash(frames[c]) && hasValidPerceptualHash(frames[i])
              ? hammingDistance64(frames[c].perceptualHash, frames[i].perceptualHash)
              : 16
          )
        );
        const motionBonus = info.motionClass === "active_motion" ? 12 : (info.motionClass === "static" ? -10 : 4);
        const newSceneBonus = chosenScenes.has(info.sceneIndex) ? 0 : 8;
        const score = info.distPrev * 0.9 + info.distNext * 0.25 + Math.min(minDistToSelected, 32) * 0.6 + motionBonus + newSceneBonus;

        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) break;
    }

    if (bestIdx >= 0) {
      chosenIndices.push(bestIdx);
      chosenSet.add(bestIdx);
      chosenScenes.add(scan.annotatedFrames[bestIdx].sceneIndex);
    }
  }

  return chosenIndices.sort((a, b) => a - b).map((idx) => frames[idx]);
}

// Canonicalize simple plural/spacing/alias variants so nearby frames deduplicate cleanly.
export function canonicalEntityKey(label) {
  let s = String(label || "")
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (/(?:chilli|chili)(?:es|s)?$/.test(s)) return s.replace(/(?:chilli|chili)(?:es|s)?$/, "chili");
  if (/^(baking sheet|sheet pan|serving tray|serving platter|platter|tray)$/.test(s)) return "tray/platter";
  if (/^(cooking pot|kadhai|kadai|wok|pot)$/.test(s)) return "pot";
  if (/^(spoon\/spatula|wooden spoon|wooden spatula|spatula)$/.test(s)) return "spatula/spoon";
  if (s.endsWith("ies") && s.length > 4) return `${s.slice(0, -3)}y`;
  if (s.endsWith("oes") && s.length > 4) return `${s.slice(0, -2)}`;
  if (s.endsWith("s") && !s.endsWith("ss") && s.length > 4) return s.slice(0, -1);
  return s;
}

// Clearly separated deterministic supporting logic for stage progression (NEVER mixed with raw model_prediction).
export function buildDeterministicStageSupport(frameSummaries = []) {
  const ordered = [...frameSummaries].sort((a, b) => (a.timestampSec || 0) - (b.timestampSec || 0));
  const rawStages = ordered.filter((f) => f.stage?.name).map((f) => ({
    frameId: f.frameId,
    timestampSec: f.timestampSec,
    timestampFormatted: f.timestampFormatted,
    stage: f.stage.name,
    confidence: f.stage.confidence
  }));

  const segments = [];
  for (const item of rawStages) {
    const last = segments[segments.length - 1];
    if (last && last.stage === item.stage) {
      last.endTimestampSec = item.timestampSec;
      last.endTimestampFormatted = item.timestampFormatted;
      last.frameIds.push(item.frameId);
      last.maxConfidence = Math.max(last.maxConfidence, item.confidence);
    } else {
      segments.push({
        stage: item.stage,
        startTimestampSec: item.timestampSec,
        startTimestampFormatted: item.timestampFormatted,
        endTimestampSec: item.timestampSec,
        endTimestampFormatted: item.timestampFormatted,
        frameIds: [item.frameId],
        maxConfidence: item.confidence
      });
    }
  }

  // Detect hook-intro serving shot (common in short cooking videos: serving at t=0 before prep/cooking)
  const hasOpeningHookPreview =
    segments.length >= 2 &&
    segments[0].stage === "serving" &&
    segments[0].startTimestampSec <= 2 &&
    segments.slice(1).some((s) => s.stage === "ingredient_addition" || s.stage === "cooking" || s.stage === "preparation");

  return {
    provenanceClass: "deterministic_rule",
    ruleId: "stage_temporal_sequence_v1",
    hasOpeningHookPreview,
    note: hasOpeningHookPreview
      ? "Deterministic sequence rule detected a finished-dish preview at 00:00 before active cooking stages."
      : "Deterministic stage timeline grouped from per-frame model stage predictions.",
    stageProgression: segments
  };
}

export function summarizeObservations(observations = []) {
  const byCategory = {
    ingredient: new Map(),
    utensil: new Map(),
    action: new Map(),
    stage: new Map(),
    text_evidence: new Map()
  };
  const verificationCounts = { unverified: 0, confirmed: 0, corrected: 0, rejected: 0 };
  let ambiguousCount = 0;

  for (const obs of observations) {
    const vs = obs.verificationStatus || "unverified";
    if (verificationCounts[vs] !== undefined) verificationCounts[vs] += 1;
    if (obs.isAmbiguous && vs !== "rejected") ambiguousCount += 1;
    if (vs === "rejected") continue;

    const bucket = byCategory[obs.category];
    if (!bucket) continue;
    const displayLabel = String(obs.correctedLabel || obs.prediction || obs.label || "").trim().toLowerCase();
    const key = canonicalEntityKey(displayLabel);
    if (!key) continue;

    const rawVisState = obs.visibilityState || (obs.visibility === "clear" ? "clearly_visible" : obs.visibility === "partial" ? "partially_visible" : "uncertain");
    const obsCertainty = enforceCertaintyConsistency({
      visibilityState: obs.isAmbiguous && rawVisState === "clearly_visible" ? "partially_visible" : rawVisState,
      confidence: obs.confidence,
      isTextOnly: obs.category === "text_evidence" || obs.evidenceBasis === "text_only"
    });
    const existing = bucket.get(key);
    if (!existing) {
      bucket.set(key, {
        label: displayLabel,
        category: obs.category,
        maxConfidence: obsCertainty.confidence,
        confidenceBand: obsCertainty.confidenceBand,
        confidenceCalibrated: false,
        occurrences: 1,
        visibility: obsCertainty.visibility,
        visibilityState: obsCertainty.visibilityState,
        evidenceBasis: obs.evidenceBasis || (obs.category === "text_evidence" ? "text_only" : "direct_visual"),
        isAmbiguous: obsCertainty.isAmbiguous,
        temporalVerified: Boolean(obs.temporalContextUsed),
        approxQuantity: obs.approxQuantity || null,
        firstTimestampSec: obs.timestampSec,
        firstTimestampFormatted: obs.timestampFormatted,
        frameIds: [obs.frameId],
        timestamps: obs.timestampFormatted ? [obs.timestampFormatted] : [],
        evidenceSamples: obs.visualEvidence ? [obs.visualEvidence] : [],
        verificationStatuses: [vs],
        modelId: obs.modelId,
        modelVersion: obs.modelVersion || obs.modelId,
        provider: obs.provider
      });
    } else {
      existing.occurrences += 1;
      if (obsCertainty.confidence > existing.maxConfidence) {
        existing.maxConfidence = obsCertainty.confidence;
        existing.label = displayLabel;
      }
      // Only upgrade visibility when an observation is genuinely clearly_visible AND high certainty (>0.62).
      if (obsCertainty.visibilityState === "clearly_visible" && !obsCertainty.isAmbiguous && obsCertainty.confidence > 0.62) {
        existing.visibility = "clear";
        existing.visibilityState = "clearly_visible";
        existing.confidenceBand = "high";
        existing.isAmbiguous = false;
      } else if (existing.visibilityState === "uncertain" && obsCertainty.visibilityState === "partially_visible") {
        existing.visibility = "partial";
        existing.visibilityState = "partially_visible";
        existing.confidenceBand = "medium";
      }
      if (obs.temporalContextUsed) existing.temporalVerified = true;
      if (!existing.approxQuantity && obs.approxQuantity) existing.approxQuantity = obs.approxQuantity;
      if (!existing.frameIds.includes(obs.frameId)) existing.frameIds.push(obs.frameId);
      if (obs.timestampFormatted && !existing.timestamps.includes(obs.timestampFormatted)) existing.timestamps.push(obs.timestampFormatted);
      if (obs.visualEvidence && existing.evidenceSamples.length < 3 && !existing.evidenceSamples.includes(obs.visualEvidence)) {
        existing.evidenceSamples.push(obs.visualEvidence);
      }
      if (!existing.verificationStatuses.includes(vs)) existing.verificationStatuses.push(vs);
    }
  }

  const sortBucket = (m) => [...m.values()].sort((a, b) => b.maxConfidence - a.maxConfidence || b.occurrences - a.occurrences);
  return {
    ingredients: sortBucket(byCategory.ingredient),
    utensils: sortBucket(byCategory.utensil),
    textEvidence: sortBucket(byCategory.text_evidence),
    actions: sortBucket(byCategory.action),
    stages: sortBucket(byCategory.stage),
    ambiguousCount,
    confidenceCalibrated: false,
    verificationCounts
  };
}

export const DEFAULT_STALE_AI_JOB_MS = 10 * 60 * 1000;

export function createVideoAnalysisModule({
  store,
  config,
  videoProcessingModule,
  providerRegistry = createVisionProviderRegistry(),
  fetchImpl = globalThis.fetch,
  speechDetector = detectSpeechEngine,
  staleJobTimeoutMs = DEFAULT_STALE_AI_JOB_MS
}) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  function resolveAwsCreds() {
    return {
      accessKeyId: config.aws.accessKeyId || process.env.AWS_ACCESS_KEY_ID || "",
      secretAccessKey: config.aws.secretAccessKey || process.env.AWS_SECRET_ACCESS_KEY || "",
      sessionToken: config.aws.sessionToken || process.env.AWS_SESSION_TOKEN || ""
    };
  }

  function useS3() {
    const creds = resolveAwsCreds();
    return config.storage.backend === "dynamodb" && Boolean(creds.accessKeyId && creds.secretAccessKey);
  }

  function localFilePath(s3Key) {
    const resolvedRoot = path.resolve(config.storage.localStorageDir);
    const resolvedTarget = path.resolve(resolvedRoot, s3Key);
    if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
      throw new ForbiddenError("Invalid storage key path");
    }
    return resolvedTarget;
  }

  function signAssetUrl(s3Key, userId, baseUrl) {
    if (!s3Key) return null;
    if (useS3()) {
      const creds = resolveAwsCreds();
      return createS3PresignedUrl({
        method: "GET",
        bucket: config.aws.s3Bucket,
        key: s3Key,
        region: config.aws.region,
        expiresIn: config.storage.presignTtlSeconds,
        ...creds
      }).url;
    }
    const token = signShortToken(
      { sub: userId, s3Key, action: "asset_download" },
      config.auth.jwtSecret,
      config.storage.presignTtlSeconds
    );
    return `${baseUrl}/media/local-asset?token=${encodeURIComponent(token)}`;
  }

  async function readFrameImageBytes(frame) {
    // Prefer full extracted frame over tiny 144x256 thumbnail so small VLMs see real utensils & food clearly.
    const key = frame.imageLocation?.key || frame.s3Key || frame.thumbnailLocation?.key || frame.thumbS3Key;
    if (!key) throw new Error(`Frame ${frame.frameId} has no stored image key`);

    if (useS3()) {
      const creds = resolveAwsCreds();
      const presigned = createS3PresignedUrl({
        method: "GET",
        bucket: frame.imageLocation?.bucket || frame.thumbnailLocation?.bucket || config.aws.s3Bucket,
        key,
        region: config.aws.region,
        expiresIn: 300,
        ...creds
      });
      const res = await fetchImpl(presigned.url, { method: "GET" });
      if (!res.ok) throw new Error(`Failed to fetch frame ${frame.frameId} from S3 (HTTP ${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    }

    const p = localFilePath(key);
    if (!fs.existsSync(p)) throw new Error(`Frame image missing on local storage: ${key}`);
    return fs.readFileSync(p);
  }

  async function saveJobRecords(job) {
    await store.putItem(job);
    const summary = {
      jobId: job.jobId,
      mediaId: job.mediaId,
      userId: job.userId,
      sessionId: job.sessionId || null,
      fileName: job.fileName || null,
      status: job.status,
      provider: job.provider || null,
      modelId: job.modelId || null,
      modelVersion: job.modelVersion || null,
      maxFramesToAnalyze: job.maxFramesToAnalyze,
      totalFramesToAnalyze: job.totalFramesToAnalyze ?? 0,
      framesAnalyzed: job.framesAnalyzed ?? 0,
      observationsCount: job.observationsCount ?? 0,
      nearbyDuplicatesSkipped: job.nearbyDuplicatesSkipped ?? 0,
      temporalFramesCount: job.temporalFramesCount ?? 0,
      avgLatencyMs: job.avgLatencyMs ?? null,
      totalLatencyMs: job.totalLatencyMs ?? null,
      errorCode: job.errorCode || null,
      errorMessage: job.errorMessage || null,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      completedAt: job.completedAt || null
    };
    await store.putItem({
      [pkAttr]: `USER#${job.userId}`,
      [skAttr]: `AI_JOB#${job.createdAt}#${job.jobId}`,
      entityType: "USER_AI_JOB_INDEX",
      ...summary
    });
    await store.putItem({
      [pkAttr]: `MEDIA#${job.mediaId}`,
      [skAttr]: `AI_JOB#${job.createdAt}#${job.jobId}`,
      entityType: "MEDIA_AI_JOB_INDEX",
      ...summary
    });

    if (job.status === "queued") {
      await store.putItem({
        [pkAttr]: "AI_ANALYSIS_QUEUE",
        [skAttr]: `JOB#${job.createdAt}#${job.jobId}`,
        entityType: "AI_ANALYSIS_QUEUE_ITEM",
        jobId: job.jobId,
        mediaId: job.mediaId,
        userId: job.userId,
        createdAt: job.createdAt
      });
    } else {
      await store.deleteItem("AI_ANALYSIS_QUEUE", `JOB#${job.createdAt}#${job.jobId}`);
    }
  }

  async function clearPreviousAnalysis(mediaId, sessionId) {
    const [prevObs, prevFrames] = await Promise.all([
      store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "AI_OBS#", limit: 1000 }),
      store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "AI_FRAME#", limit: 200 })
    ]);
    for (const item of [...prevObs, ...prevFrames]) {
      await store.deleteItem(item[pkAttr], item[skAttr]);
    }
    if (sessionId) {
      const sesObs = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "OBS#", limit: 500 });
      for (const o of sesObs) {
        if (o.source === "ai_vision_worker" && o.mediaId === mediaId) {
          await store.deleteItem(o[pkAttr], o[skAttr]);
        }
      }
    }
  }

  async function processAnalysisJob(jobId) {
    const job = await store.getItem(`AI_JOB#${jobId}`, "META");
    if (!job) throw new NotFoundError("AI analysis job not found");

    const media = await store.getItem(`MEDIA#${job.mediaId}`, "META");
    if (!media) {
      const failed = {
        ...job,
        status: "failed",
        errorCode: "VIDEO_NOT_FOUND",
        errorMessage: "Original video record not found",
        updatedAt: new Date().toISOString()
      };
      await saveJobRecords(failed);
      return stripDbKeys(failed, pkAttr, skAttr);
    }

    const startedAt = new Date().toISOString();
    let running = {
      ...job,
      status: "analyzing",
      startedAt,
      workerHint: null,
      errorCode: null,
      errorMessage: null,
      updatedAt: startedAt
    };
    await saveJobRecords(running);

    try {
      let extractedFrames = await store.queryByPk(`MEDIA#${media.mediaId}`, {
        skPrefix: "EXTRACTED_FRAME#",
        limit: 500
      });
      if (extractedFrames.length === 0 && videoProcessingModule) {
        const extJob = await videoProcessingModule.enqueueProcessing(
          media.mediaId,
          { userId: media.userId },
          { intervalSec: 5, mode: "sync" },
          ""
        );
        if (extJob.status === "failed") {
          const e = new Error(extJob.errorMessage || "Frame extraction failed before AI vision");
          e.code = extJob.errorCode || "FRAME_EXTRACTION_FAILED";
          throw e;
        }
        extractedFrames = await store.queryByPk(`MEDIA#${media.mediaId}`, {
          skPrefix: "EXTRACTED_FRAME#",
          limit: 500
        });
      }

      if (extractedFrames.length === 0) {
        const e = new Error("No extracted frames available for this video. Run frame extraction first.");
        e.code = "NO_EXTRACTED_FRAMES";
        throw e;
      }

      const provider = await providerRegistry.resolveProvider(job.requestedProvider || "auto");
      const targetFrames = selectSampleFrames(extractedFrames, job.maxFramesToAnalyze || 6);
      const frameIndexMap = new Map(extractedFrames.map((f, i) => [f.frameId, i]));

      // Frame-level cache lookup (bypassed cleanly whenever job.force === true)
      const cachedFrameById = new Map();
      const cachedObsByFrameId = new Map();
      if (!job.force) {
        const [prevFrames, prevObs] = await Promise.all([
          store.queryByPk(`MEDIA#${media.mediaId}`, { skPrefix: "AI_FRAME#", limit: 200 }),
          store.queryByPk(`MEDIA#${media.mediaId}`, { skPrefix: "AI_OBS#", limit: 1000 })
        ]);
        for (const pf of prevFrames) cachedFrameById.set(pf.frameId, pf);
        for (const po of prevObs) {
          if (!cachedObsByFrameId.has(po.frameId)) cachedObsByFrameId.set(po.frameId, []);
          cachedObsByFrameId.get(po.frameId).push(po);
        }
      }

      const reusableFrameIds = new Set();
      if (!job.force) {
        for (const frame of targetFrames) {
          const origIdx = frameIndexMap.get(frame.frameId) ?? -1;
          const prevFrame = origIdx > 0 ? extractedFrames[origIdx - 1] : null;
          const wantTemporal = Boolean(provider.supportsTemporalMultiFrame && shouldUseTemporalPair(prevFrame, frame));
          const cf = cachedFrameById.get(frame.frameId);
          const co = cachedObsByFrameId.get(frame.frameId) || [];
          if (
            cf &&
            co.length > 0 &&
            cf.provider === provider.id &&
            cf.modelId === provider.modelId &&
            cf.promptVersion === VISION_PROMPT_VERSION &&
            Boolean(cf.temporalContextUsed) === wantTemporal
          ) {
            reusableFrameIds.add(frame.frameId);
          }
        }
      }

      running = {
        ...running,
        provider: provider.id,
        modelId: provider.modelId,
        modelVersion: provider.modelVersion || provider.modelId,
        promptVersion: VISION_PROMPT_VERSION,
        totalFramesToAnalyze: targetFrames.length,
        framesAnalyzed: 0,
        cachedFramesReused: 0,
        temporalFramesSkippedStatic: 0,
        updatedAt: new Date().toISOString()
      };
      await saveJobRecords(running);

      if (reusableFrameIds.size === 0) {
        await clearPreviousAnalysis(media.mediaId, media.sessionId);
      } else {
        // Keep reusable cached frame & observation rows intact (preserving user verifications); delete only non-reusable ones.
        const [prevObs, prevFrames] = await Promise.all([
          store.queryByPk(`MEDIA#${media.mediaId}`, { skPrefix: "AI_OBS#", limit: 1000 }),
          store.queryByPk(`MEDIA#${media.mediaId}`, { skPrefix: "AI_FRAME#", limit: 200 })
        ]);
        for (const item of [...prevObs, ...prevFrames]) {
          if (!reusableFrameIds.has(item.frameId)) {
            await store.deleteItem(item[pkAttr], item[skAttr]);
          }
        }
      }

      // Per-job S3/local frame byte cache + lookahead prefetcher (overlaps S3 I/O with sequential GPU inference)
      const frameBytesPromises = new Map();
      const getFrameBytes = (frameObj) => {
        if (!frameObj) return Promise.resolve(null);
        if (!frameBytesPromises.has(frameObj.frameId)) {
          frameBytesPromises.set(
            frameObj.frameId,
            readFrameImageBytes(frameObj).catch((err) => {
              frameBytesPromises.delete(frameObj.frameId);
              throw err;
            })
          );
        }
        return frameBytesPromises.get(frameObj.frameId);
      };

      const prefetchTargetAt = (idx) => {
        const nextFrame = targetFrames[idx];
        if (!nextFrame || reusableFrameIds.has(nextFrame.frameId)) return;
        getFrameBytes(nextFrame).catch(() => {});
        const origIdx = frameIndexMap.get(nextFrame.frameId) ?? -1;
        const prevFrame = origIdx > 0 ? extractedFrames[origIdx - 1] : null;
        if (prevFrame && provider.supportsTemporalMultiFrame && shouldUseTemporalPair(prevFrame, nextFrame)) {
          getFrameBytes(prevFrame).catch(() => {});
        }
      };

      const savedObservations = [];
      const latencies = [];
      const frameWarnings = [];
      const recentEntitySeenAt = new Map(); // `${category}:${canonicalKey}` -> { timestampSec, confidence }
      let nearbyDuplicatesSkipped = 0;
      let temporalFramesCount = 0;
      let temporalFramesSkippedStatic = 0;
      let cachedFramesReused = 0;
      let completedFrameCount = 0;
      const batchStart = Date.now();

      for (let i = 0; i < targetFrames.length; i++) {
        const frame = targetFrames[i];
        const origIdx = frameIndexMap.get(frame.frameId) ?? -1;
        const prevFrame = origIdx > 0 ? extractedFrames[origIdx - 1] : null;
        const useTemporal = Boolean(provider.supportsTemporalMultiFrame && shouldUseTemporalPair(prevFrame, frame));
        if (prevFrame && provider.supportsTemporalMultiFrame && !useTemporal) {
          temporalFramesSkippedStatic += 1;
        }

        // Reuse valid cached frame analysis & observations without calling Ollama again
        if (reusableFrameIds.has(frame.frameId)) {
          const cf = cachedFrameById.get(frame.frameId);
          const co = cachedObsByFrameId.get(frame.frameId) || [];
          cachedFramesReused += 1;
          completedFrameCount += 1;
          if (cf?.temporalContextUsed) temporalFramesCount += 1;
          for (const o of co) {
            savedObservations.push(stripDbKeys(o, pkAttr, skAttr));
            if (o.category === "ingredient" || o.category === "utensil" || o.category === "action" || o.category === "text_evidence") {
              recentEntitySeenAt.set(`${o.category}:${canonicalEntityKey(o.label)}`, { timestampSec: frame.timestampSec || 0, confidence: o.confidence || 0.7 });
            }
          }
          running = {
            ...running,
            framesAnalyzed: completedFrameCount,
            cachedFramesReused,
            temporalFramesSkippedStatic,
            observationsCount: savedObservations.length,
            nearbyDuplicatesSkipped,
            temporalFramesCount,
            updatedAt: new Date().toISOString()
          };
          await saveJobRecords(running);
          continue;
        }

        // Start prefetching next target frame's bytes from S3/disk while current frame runs on GPU
        prefetchTargetAt(i + 1);

        const [imgBuf, prevImageBuffer] = await Promise.all([
          getFrameBytes(frame),
          useTemporal ? getFrameBytes(prevFrame).catch(() => null) : Promise.resolve(null)
        ]);

        let pred;
        try {
          pred = await provider.analyzeFrame({
            imageBuffer: imgBuf,
            prevImageBuffer,
            mimeType: "image/jpeg",
            timestampSec: frame.timestampSec,
            timestampFormatted: frame.timestampFormatted,
            prevTimestampFormatted: prevImageBuffer ? (prevFrame?.timestampFormatted || null) : null,
            frameId: frame.frameId
          });
        } catch (frameErr) {
          if (frameErr.code === "AI_PROVIDER_UNAVAILABLE") throw frameErr;
          frameWarnings.push(`Frame ${frame.frameId} (${frame.timestampFormatted}): ${frameErr.message}`);
          continue;
        }

        if (pred.temporalContextUsed) temporalFramesCount += 1;
        latencies.push(pred.latencyMs);
        completedFrameCount += 1;
        const now = new Date().toISOString();
        const tsPadded = String(Math.round((frame.timestampSec || 0) * 100)).padStart(9, "0");

        await store.putItem({
          [pkAttr]: `MEDIA#${media.mediaId}`,
          [skAttr]: `AI_FRAME#${tsPadded}#${frame.frameId}`,
          entityType: "AI_FRAME_ANALYSIS",
          frameId: frame.frameId,
          temporalContextFrameId: prevImageBuffer ? prevFrame.frameId : null,
          videoId: media.mediaId,
          jobId: job.jobId,
          userId: media.userId,
          timestampSec: frame.timestampSec,
          timestampMs: frame.timestampMs,
          timestampFormatted: frame.timestampFormatted,
          provider: pred.provider,
          modelId: pred.modelId,
          modelVersion: pred.modelVersion || pred.modelId,
          promptVersion: VISION_PROMPT_VERSION,
          latencyMs: pred.latencyMs,
          ...(pred.evalCount != null ? { evalCount: pred.evalCount } : {}),
          ...(pred.finishReason ? { finishReason: pred.finishReason } : {}),
          temporalContextUsed: Boolean(pred.temporalContextUsed),
          provenanceClass: "model_prediction",
          stage: pred.stage,
          sceneSummary: pred.sceneSummary,
          createdAt: now
        });

        await store.putItem({
          ...frame,
          aiVisionApplied: true,
          aiAnalysis: {
            status: "completed",
            aiVisionApplied: true,
            provider: pred.provider,
            modelId: pred.modelId,
            modelVersion: pred.modelVersion || pred.modelId,
            latencyMs: pred.latencyMs,
            temporalContextUsed: Boolean(pred.temporalContextUsed),
            stage: pred.stage,
            sceneSummary: pred.sceneSummary,
            ingredientCount: pred.ingredients.length,
            utensilCount: pred.utensils.length,
            actionCount: pred.actions.length,
            analyzedAt: now
          }
        });

        const emitObs = async (
          category,
          label,
          {
            approxQuantity = null,
            confidence,
            rawModelConfidence = null,
            confidenceBand = null,
            visualEvidence,
            visibility = "clear",
            visibilityState = null,
            evidenceBasis = null,
            isAmbiguous = false,
            evidenceType = null,
            temporalContextUsed = false
          }
        ) => {
          const obsId = `aobs_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
          const resolvedVisState = visibilityState || (visibility === "clear" ? "clearly_visible" : visibility === "partial" ? "partially_visible" : "uncertain");
          const doc = {
            [pkAttr]: `MEDIA#${media.mediaId}`,
            [skAttr]: `AI_OBS#${tsPadded}#${obsId}`,
            entityType: "AI_OBSERVATION",
            detectionId: obsId,
            observationId: obsId,
            videoId: media.mediaId,
            mediaId: media.mediaId,
            frameId: frame.frameId,
            temporalContextFrameId: temporalContextUsed && prevFrame ? prevFrame.frameId : null,
            jobId: job.jobId,
            sessionId: media.sessionId || null,
            userId: media.userId,
            category,
            prediction: label,
            label,
            visibility,
            visibilityState: resolvedVisState,
            evidenceBasis: evidenceBasis || (category === "text_evidence" ? "text_only" : "direct_visual"),
            isAmbiguous: Boolean(isAmbiguous),
            approxQuantity,
            confidence,
            ...(rawModelConfidence !== null && rawModelConfidence !== undefined ? { rawModelConfidence } : {}),
            confidenceBand: confidenceBand || (category === "text_evidence" ? "text_only" : resolvedVisState === "clearly_visible" ? "high" : resolvedVisState === "partially_visible" ? "medium" : "low"),
            confidenceCalibrated: false,
            evidenceType,
            temporalContextUsed: Boolean(temporalContextUsed),
            visualEvidence: visualEvidence || "",
            evidenceReference: {
              videoId: media.mediaId,
              frameId: frame.frameId,
              temporalContextFrameId: temporalContextUsed && prevFrame ? prevFrame.frameId : null,
              timestampSec: frame.timestampSec,
              timestampFormatted: frame.timestampFormatted,
              visualEvidence: visualEvidence || ""
            },
            timestampSec: frame.timestampSec,
            timestampMs: frame.timestampMs,
            timestampFormatted: frame.timestampFormatted,
            provenanceClass: "model_prediction",
            provider: pred.provider,
            modelId: pred.modelId,
            modelVersion: pred.modelVersion || pred.modelId,
            verificationStatus: "unverified",
            correctedLabel: null,
            correctionNote: null,
            verifiedAt: null,
            verifiedBy: null,
            createdAt: now,
            updatedAt: now
          };
          await store.putItem(doc);
          savedObservations.push(stripDbKeys(doc, pkAttr, skAttr));
        };

        const shouldSkipNearbyDuplicate = (category, name, confidence, extraKeep = false) => {
          const key = `${category}:${canonicalEntityKey(name)}`;
          const prevSeen = recentEntitySeenAt.get(key);
          if (
            prevSeen &&
            Math.abs((frame.timestampSec || 0) - prevSeen.timestampSec) <= 10 &&
            confidence < prevSeen.confidence + 0.12 &&
            !extraKeep
          ) {
            nearbyDuplicatesSkipped += 1;
            return true;
          }
          recentEntitySeenAt.set(key, { timestampSec: frame.timestampSec || 0, confidence });
          return false;
        };

        // Nearby-frame deduplication across ingredients, utensils, text_evidence, and actions (<= 10s window)
        for (const ing of pred.ingredients) {
          if (shouldSkipNearbyDuplicate("ingredient", ing.name, ing.confidence, Boolean(ing.approxQuantity))) continue;
          await emitObs("ingredient", ing.name, {
            approxQuantity: ing.approxQuantity,
            confidence: ing.confidence,
            rawModelConfidence: ing.rawModelConfidence,
            confidenceBand: ing.confidenceBand,
            visualEvidence: ing.visualEvidence,
            visibility: ing.visibility || "clear",
            visibilityState: ing.visibilityState,
            evidenceBasis: ing.evidenceBasis,
            isAmbiguous: Boolean(ing.isAmbiguous)
          });
        }

        for (const ut of pred.utensils) {
          if (shouldSkipNearbyDuplicate("utensil", ut.name, ut.confidence)) continue;
          await emitObs("utensil", ut.name, {
            confidence: ut.confidence,
            rawModelConfidence: ut.rawModelConfidence,
            confidenceBand: ut.confidenceBand,
            visualEvidence: ut.visualEvidence,
            visibility: ut.visibility || "clear",
            visibilityState: ut.visibilityState,
            evidenceBasis: ut.evidenceBasis,
            isAmbiguous: Boolean(ut.isAmbiguous)
          });
        }

        for (const te of (pred.textEvidence || [])) {
          if (shouldSkipNearbyDuplicate("text_evidence", te.text || te.name, te.confidence)) continue;
          await emitObs("text_evidence", te.text || te.name, {
            confidence: te.confidence,
            confidenceBand: "text_only",
            visualEvidence: te.visualEvidence,
            visibility: "ambiguous",
            visibilityState: "uncertain",
            evidenceBasis: "text_only",
            isAmbiguous: true
          });
        }

        for (const act of pred.actions) {
          // Never let a weaker single-frame action shadow a 2-frame temporal_motion action; use a tighter 6s window for actions.
          const actKey = `action:${canonicalEntityKey(act.name)}`;
          const prevAct = recentEntitySeenAt.get(actKey);
          const isDuplicateAction =
            prevAct &&
            Math.abs((frame.timestampSec || 0) - prevAct.timestampSec) <= 6 &&
            act.confidence <= prevAct.confidence &&
            !(act.temporalContextUsed && !prevAct.temporalContextUsed);
          if (isDuplicateAction) {
            nearbyDuplicatesSkipped += 1;
            continue;
          }
          recentEntitySeenAt.set(actKey, {
            timestampSec: frame.timestampSec || 0,
            confidence: act.confidence,
            temporalContextUsed: Boolean(act.temporalContextUsed)
          });
          await emitObs("action", act.name, {
            confidence: act.confidence,
            confidenceBand: act.confidenceBand,
            visualEvidence: act.visualEvidence,
            visibility: act.visibility || "clear",
            visibilityState: act.visibilityState,
            isAmbiguous: Boolean(act.isAmbiguous),
            evidenceType: act.evidenceType,
            temporalContextUsed: Boolean(act.temporalContextUsed)
          });
        }

        if (pred.stage) {
          await emitObs("stage", pred.stage.name, {
            confidence: pred.stage.confidence,
            confidenceBand: pred.stage.confidenceBand,
            visualEvidence: pred.stage.reason,
            temporalContextUsed: Boolean(pred.temporalContextUsed)
          });
        }

        if (media.sessionId && (pred.sceneSummary || pred.ingredients.length > 0)) {
          const sesObsId = `obs_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
          const sesTsPadded = String(Math.round((frame.timestampSec || 0) * 10)).padStart(8, "0");
          await store.putItem({
            [pkAttr]: `SESSION#${media.sessionId}`,
            [skAttr]: `OBS#${sesTsPadded}#${sesObsId}`,
            entityType: "MULTIMODAL_OBSERVATION",
            observationId: sesObsId,
            sessionId: media.sessionId,
            userId: media.userId,
            stageId: null,
            mediaId: media.mediaId,
            frameId: frame.frameId,
            modality: "image_observation",
            provenanceClass: "model_prediction",
            source: "ai_vision_worker",
            modelId: pred.modelId,
            evidenceQuality: "medium",
            confidence: pred.stage?.confidence ?? 0.75,
            timestampSec: frame.timestampSec,
            payload: {
              text: pred.sceneSummary || `AI detected ${pred.ingredients.map((i) => i.name).join(", ")}`,
              ingredients: pred.ingredients.map((i) => i.name),
              utensils: pred.utensils.map((u) => u.name),
              actions: pred.actions.map((a) => a.name),
              stage: pred.stage?.name || null
            },
            createdAt: now
          });
        }

        running = {
          ...running,
          framesAnalyzed: completedFrameCount,
          cachedFramesReused,
          temporalFramesSkippedStatic,
          observationsCount: savedObservations.length,
          nearbyDuplicatesSkipped,
          temporalFramesCount,
          updatedAt: new Date().toISOString()
        };
        await saveJobRecords(running);
      }

      if (completedFrameCount === 0) {
        const e = new Error(frameWarnings[0] || "AI vision model could not produce valid predictions for any frame");
        e.code = "AI_INFERENCE_FAILED";
        throw e;
      }

      const totalLatencyMs = Date.now() - batchStart;
      const avgLatencyMs = latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : 0;
      const completedAt = new Date().toISOString();
      const speechStatus = speechDetector();

      const completedJob = {
        ...running,
        status: "completed",
        framesAnalyzed: completedFrameCount,
        cachedFramesReused,
        temporalFramesSkippedStatic,
        observationsCount: savedObservations.length,
        nearbyDuplicatesSkipped,
        temporalFramesCount,
        avgLatencyMs,
        totalLatencyMs,
        frameWarnings,
        speechStatus: {
          available: speechStatus.available,
          engine: speechStatus.engine,
          supportedLanguages: speechStatus.supportedLanguages,
          note: speechStatus.setupHint || "Ready for audio transcription"
        },
        completedAt,
        updatedAt: completedAt
      };
      await saveJobRecords(completedJob);

      await store.putItem({
        ...media,
        latestAiJobId: job.jobId,
        aiAnalysisStatus: "completed",
        aiModelId: provider.modelId,
        aiModelVersion: provider.modelVersion || provider.modelId,
        aiProvider: provider.id,
        updatedAt: completedAt
      });

      return stripDbKeys(completedJob, pkAttr, skAttr);
    } catch (err) {
      const failedAt = new Date().toISOString();
      const failedJob = {
        ...running,
        status: "failed",
        errorCode: err.code || "AI_ANALYSIS_FAILED",
        errorMessage: err.message || "AI vision analysis failed",
        updatedAt: failedAt
      };
      await saveJobRecords(failedJob);
      await store.putItem({
        ...media,
        latestAiJobId: job.jobId,
        aiAnalysisStatus: "failed",
        updatedAt: failedAt
      });
      return stripDbKeys(failedJob, pkAttr, skAttr);
    }
  }

  return {
    processAnalysisJob,

    async listProviders() {
      const vision = await providerRegistry.inspectAll();
      const speech = speechDetector();
      const activeVision = Object.values(vision).find((p) => p.available) || null;
      return {
        activeVisionProvider: activeVision
          ? { id: activeVision.id, modelId: activeVision.modelId, modelVersion: activeVision.modelVersion }
          : null,
        vision,
        speech,
        limitations: [
          "NVIDIA Nemotron 3 Nano Omni (~31.6B MoE, 21-62 GB VRAM) cannot load locally on 8 GB RAM; adapter is ready via NEMOTRON_API_URL.",
          "Action detection uses 2-frame temporal context (5s gap); very fast micro-actions (brief chopping/pinching between 5s samples) may be missed and are never fabricated.",
          "Approximate quantities from 2D frames are rough visual estimates — use Gesture-to-Quantity or human confirmation for accuracy."
        ]
      };
    },

    async enqueueAnalysis(mediaId, user, body = {}) {
      const media = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!media) throw new NotFoundError("Media record not found");
      if (media.userId !== user.userId) throw new ForbiddenError("Not authorized for this media item");
      if (media.kind !== "video") throw new ValidationError("AI vision analysis only supports uploaded cooking videos");
      if (media.status !== "uploaded") throw new ConflictError("Confirm video upload before running AI analysis");

      const data = assertValid({
        provider: validateString(body.provider ?? "auto", "provider", { enumValues: ["auto", "ollama_vlm", "nemotron_omni"] }),
        maxFramesToAnalyze: validateNumber(body.maxFramesToAnalyze ?? 6, "maxFramesToAnalyze", { integer: true, min: 1, max: 24 }),
        mode: validateString(body.mode ?? "auto", "mode", { enumValues: ["auto", "queue_only", "sync"] })
      });
      const force = Boolean(body.force);

      const existingJobs = await store.queryByPk(`MEDIA#${mediaId}`, {
        skPrefix: "AI_JOB#",
        limit: 50,
        scanForward: false
      });

      const active = existingJobs.find((j) => j.status === "queued" || j.status === "analyzing");
      if (active) {
        const full = (await store.getItem(`AI_JOB#${active.jobId}`, "META")) || active;
        const lastBeatMs = Date.parse(full.updatedAt || full.startedAt || full.createdAt || 0);
        const isStale = full.status === "analyzing" && Number.isFinite(lastBeatMs) && (Date.now() - lastBeatMs) > staleJobTimeoutMs;
        if (isStale) {
          const recoveredAt = new Date().toISOString();
          await saveJobRecords({
            ...full,
            [pkAttr]: `AI_JOB#${full.jobId}`,
            [skAttr]: "META",
            entityType: "AI_JOB",
            status: "failed",
            workerHint: null,
            errorCode: "WORKER_INTERRUPTED",
            errorMessage: "Previous AI vision worker stopped before completion; superseded for retry.",
            updatedAt: recoveredAt
          });
        } else {
          return { ...stripDbKeys(full, pkAttr, skAttr), alreadyInProgress: true, reusedExisting: false };
        }
      }

      if (!force) {
        const done = existingJobs.find(
          (j) =>
            j.status === "completed" &&
            Number(j.maxFramesToAnalyze) === data.maxFramesToAnalyze &&
            (data.provider === "auto" || j.provider === data.provider)
        );
        if (done) {
          const full = await store.getItem(`AI_JOB#${done.jobId}`, "META");
          return { ...stripDbKeys(full || done, pkAttr, skAttr), reusedExisting: true, alreadyInProgress: false };
        }
      }

      const now = new Date().toISOString();
      const jobId = `aijob_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

      let canRunLocally = false;
      let resolvedPreview = null;
      if (!config.isLambda && data.mode !== "queue_only") {
        try {
          const p = await providerRegistry.resolveProvider(data.provider);
          canRunLocally = Boolean(p);
          resolvedPreview = { id: p.id, modelId: p.modelId, modelVersion: p.modelVersion || p.modelId };
        } catch {
          canRunLocally = false;
        }
      }

      const job = {
        [pkAttr]: `AI_JOB#${jobId}`,
        [skAttr]: "META",
        entityType: "AI_JOB",
        jobId,
        mediaId,
        userId: user.userId,
        sessionId: media.sessionId || null,
        fileName: media.fileName || media.mediaId,
        status: "queued",
        force,
        requestedProvider: data.provider,
        provider: resolvedPreview?.id || null,
        modelId: resolvedPreview?.modelId || null,
        modelVersion: resolvedPreview?.modelVersion || null,
        maxFramesToAnalyze: data.maxFramesToAnalyze,
        totalFramesToAnalyze: 0,
        framesAnalyzed: 0,
        observationsCount: 0,
        nearbyDuplicatesSkipped: 0,
        temporalFramesCount: 0,
        avgLatencyMs: null,
        totalLatencyMs: null,
        workerRequired: Boolean(config.isLambda || !canRunLocally || data.mode === "queue_only"),
        workerHint: config.isLambda || !canRunLocally
          ? "Queued for out-of-band AI worker (`npm run worker:video`). Heavy multimodal inference runs outside Lambda."
          : null,
        createdAt: now,
        updatedAt: now
      };

      await saveJobRecords(job);
      await store.putItem({
        ...media,
        latestAiJobId: jobId,
        aiAnalysisStatus: "queued",
        updatedAt: now
      });

      if (!config.isLambda && data.mode !== "queue_only") {
        if (data.mode === "sync") {
          const done = await processAnalysisJob(jobId);
          return { ...done, reusedExisting: false, alreadyInProgress: false };
        }
        if (canRunLocally) {
          setImmediate(() => {
            processAnalysisJob(jobId).catch(() => { });
          });
        }
      }

      return { ...stripDbKeys(job, pkAttr, skAttr), reusedExisting: false, alreadyInProgress: false };
    },

    async getMediaAnalysis(mediaId, user, baseUrl = "") {
      const media = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!media) throw new NotFoundError("Media record not found");
      if (media.userId !== user.userId) throw new ForbiddenError("Not authorized for this media item");

      const [jobs, obsRows, frameRows, extractedRows] = await Promise.all([
        store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "AI_JOB#", limit: 20, scanForward: false }),
        store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "AI_OBS#", limit: 1000 }),
        store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "AI_FRAME#", limit: 200 }),
        store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "EXTRACTED_FRAME#", limit: 500 })
      ]);

      const frameById = new Map(extractedRows.map((f) => [f.frameId, f]));
      const latestJobSummary = jobs[0] ? stripDbKeys(jobs[0], pkAttr, skAttr) : null;
      const latestJobFull = latestJobSummary
        ? stripDbKeys((await store.getItem(`AI_JOB#${latestJobSummary.jobId}`, "META")) || latestJobSummary, pkAttr, skAttr)
        : null;

      const observations = obsRows.map((row) => {
        const clean = stripDbKeys(row, pkAttr, skAttr);
        const f = frameById.get(clean.frameId);
        return {
          ...clean,
          detectionId: clean.detectionId || clean.observationId,
          prediction: clean.prediction || clean.label,
          thumbnailUrl: f ? signAssetUrl(f.thumbnailLocation?.key || f.thumbS3Key, user.userId, baseUrl) : null,
          frameImageUrl: f ? signAssetUrl(f.imageLocation?.key || f.s3Key, user.userId, baseUrl) : null
        };
      });

      const frameSummaries = frameRows.map((row) => {
        const clean = stripDbKeys(row, pkAttr, skAttr);
        const f = frameById.get(clean.frameId);
        return {
          ...clean,
          thumbnailUrl: f ? signAssetUrl(f.thumbnailLocation?.key || f.thumbS3Key, user.userId, baseUrl) : null,
          frameImageUrl: f ? signAssetUrl(f.imageLocation?.key || f.s3Key, user.userId, baseUrl) : null
        };
      });

      const summary = summarizeObservations(observations);
      const deterministicSupport = buildDeterministicStageSupport(frameSummaries);
      const userVerified = observations.filter((o) => o.verificationStatus && o.verificationStatus !== "unverified");
      const speech = speechDetector();

      return {
        mediaId,
        fileName: media.fileName || media.mediaId,
        sessionId: media.sessionId || null,
        status: latestJobFull?.status || media.aiAnalysisStatus || "not_started",
        latestJob: latestJobFull,
        provenanceClass: "model_prediction",
        modelId: latestJobFull?.modelId || null,
        modelVersion: latestJobFull?.modelVersion || latestJobFull?.modelId || null,
        provider: latestJobFull?.provider || null,
        summary,
        deterministicSupport,
        userVerifiedCount: userVerified.length,
        frameSummaries,
        observations,
        speech: {
          available: speech.available,
          engine: speech.engine,
          supportedLanguages: speech.supportedLanguages,
          status: speech.available ? "ready" : (speech.cliInstalled ? "model_not_downloaded" : "cli_not_installed"),
          note: speech.setupHint
        }
      };
    },

    async verifyObservation(mediaId, observationId, user, body = {}) {
      const media = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!media) throw new NotFoundError("Media record not found");
      if (media.userId !== user.userId) throw new ForbiddenError("Not authorized for this media item");

      const data = assertValid({
        verificationStatus: validateString(body.verificationStatus, "verificationStatus", {
          required: true,
          enumValues: ["unverified", "confirmed", "corrected", "rejected"]
        }),
        correctedLabel: validateString(body.correctedLabel, "correctedLabel", { max: 80 }),
        correctionNote: validateString(body.correctionNote, "correctionNote", { max: 240 })
      });

      if (data.verificationStatus === "corrected" && (!data.correctedLabel || data.correctedLabel.trim().length < 2)) {
        throw new ValidationError("correctedLabel (2+ chars) is required when verificationStatus is 'corrected'");
      }

      const rows = await store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "AI_OBS#", limit: 1000 });
      const target = rows.find((r) => r.observationId === observationId || r.detectionId === observationId);
      if (!target) throw new NotFoundError("AI observation not found for this video");

      const now = new Date().toISOString();
      const updated = {
        ...target,
        verificationStatus: data.verificationStatus,
        correctedLabel: data.verificationStatus === "corrected" ? data.correctedLabel.trim().toLowerCase() : null,
        correctionNote: data.correctionNote ? data.correctionNote.trim() : null,
        verifiedAt: data.verificationStatus === "unverified" ? null : now,
        verifiedBy: data.verificationStatus === "unverified" ? null : user.userId,
        updatedAt: now
      };
      await store.putItem(updated);
      return stripDbKeys(updated, pkAttr, skAttr);
    },

    async listJobs(user, query = {}) {
      const { limit, offset } = parsePagination(query);
      const items = await store.queryByPk(`USER#${user.userId}`, {
        skPrefix: "AI_JOB#",
        limit: 200,
        scanForward: false
      });
      const mediaId = query.mediaId ? String(query.mediaId) : null;
      const status = query.status ? String(query.status) : null;
      const filtered = items
        .map((j) => stripDbKeys(j, pkAttr, skAttr))
        .filter((j) => (!mediaId || j.mediaId === mediaId) && (!status || j.status === status));

      return { items: filtered.slice(offset, offset + limit), total: filtered.length, limit, offset };
    },

    async getJob(jobId, user, baseUrl = "", { lightweight = false } = {}) {
      const job = await store.getItem(`AI_JOB#${jobId}`, "META");
      if (!job) throw new NotFoundError("AI analysis job not found");
      if (job.userId !== user.userId) throw new ForbiddenError("Not authorized for this AI analysis job");
      const cleanJob = stripDbKeys(job, pkAttr, skAttr);

      // Lightweight polling avoids re-fetching EXTRACTED_FRAME# and signing all S3 thumbnails while job is still running.
      if (lightweight && (job.status === "queued" || job.status === "analyzing")) {
        const obsRows = await store.queryByPk(`MEDIA#${job.mediaId}`, { skPrefix: "AI_OBS#", limit: 500 });
        const cleanObs = obsRows.map((o) => stripDbKeys(o, pkAttr, skAttr));
        return {
          ...cleanJob,
          lightweight: true,
          partialAnalysis: {
            mediaId: job.mediaId,
            fileName: job.fileName || job.mediaId,
            status: job.status,
            latestJob: cleanJob,
            provenanceClass: "model_prediction",
            modelId: cleanJob.modelId || null,
            modelVersion: cleanJob.modelVersion || cleanJob.modelId || null,
            provider: cleanJob.provider || null,
            summary: summarizeObservations(cleanObs),
            observations: cleanObs
          }
        };
      }

      const analysis = await this.getMediaAnalysis(job.mediaId, user, baseUrl);
      return { ...cleanJob, lightweight: false, analysis };
    },

    async generateRecipeDraft(mediaId, user, body = {}, baseUrl = "") {
      const analysis = await this.getMediaAnalysis(mediaId, user, baseUrl);
      const data = assertValid({
        title: validateString(body.title, "title", { max: 160 }),
        cuisine: validateString(body.cuisine, "cuisine", { max: 80 })
      });
      return buildRecipeDraftFromAnalysis(analysis, data);
    },

    async processQueuedAnalysisJobs({ limit = 10 } = {}) {
      const queued = await store.queryByPk("AI_ANALYSIS_QUEUE", { skPrefix: "JOB#", limit });
      const processed = [];
      for (const item of queued) {
        processed.push(await processAnalysisJob(item.jobId));
      }
      return processed;
    }
  };
}
