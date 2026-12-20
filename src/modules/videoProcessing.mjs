import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createS3PresignedUrl } from "../aws/sigv4.mjs";
import { stripDbKeys } from "../db/index.mjs";
import { signShortToken, verifyShortToken } from "../lib/auth.mjs";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError
} from "../lib/errors.mjs";
import { assertValid, parsePagination, validateNumber, validateString } from "../lib/validate.mjs";
import {
  detectVideoEngine,
  extractVideoFrames,
  runVisualAnalyzers
} from "../processing/videoProcessor.mjs";

export const DEFAULT_STALE_VIDEO_JOB_MS = 5 * 60 * 1000;

export function createVideoProcessingModule({
  store,
  config,
  fetchImpl = globalThis.fetch,
  extractorImpl = extractVideoFrames,
  engineDetector = detectVideoEngine,
  visualAnalyzers = [],
  staleJobTimeoutMs = DEFAULT_STALE_VIDEO_JOB_MS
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

  function signAssetDownloadUrl(s3Key, userId, baseUrl) {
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

  async function persistAssetBytes(s3Key, buffer, contentType = "image/jpeg") {
    if (useS3()) {
      const creds = resolveAwsCreds();
      const presigned = createS3PresignedUrl({
        method: "PUT",
        bucket: config.aws.s3Bucket,
        key: s3Key,
        region: config.aws.region,
        expiresIn: 600,
        contentType,
        ...creds
      });
      const res = await fetchImpl(presigned.url, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: buffer
      });
      if (!res.ok) {
        const err = new Error(`Failed to upload extracted frame to S3 (${res.status})`);
        err.code = "STORAGE_WRITE_FAILED";
        throw err;
      }
      return { storageProvider: "s3", bucket: config.aws.s3Bucket, key: s3Key };
    }

    const target = localFilePath(s3Key);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buffer);
    return { storageProvider: "local", bucket: config.aws.s3Bucket, key: s3Key };
  }

  async function materializeVideoToTempFile(media, workDir) {
    const ext = path.extname(media.s3Key || media.fileName || ".mp4") || ".mp4";
    const destPath = path.join(workDir, `source_${media.mediaId}${ext}`);

    if (useS3()) {
      const creds = resolveAwsCreds();
      const presigned = createS3PresignedUrl({
        method: "GET",
        bucket: media.s3Bucket || config.aws.s3Bucket,
        key: media.s3Key,
        region: config.aws.region,
        expiresIn: 600,
        ...creds
      });
      const res = await fetchImpl(presigned.url, { method: "GET" });
      if (!res.ok) {
        const err = new Error(`Could not retrieve source video from S3 (HTTP ${res.status})`);
        err.code = "VIDEO_NOT_FOUND";
        throw err;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(destPath, buf);
      return destPath;
    }

    const localSrc = localFilePath(media.s3Key);
    if (!fs.existsSync(localSrc)) {
      const err = new Error("Uploaded video binary not found in local storage");
      err.code = "VIDEO_NOT_FOUND";
      throw err;
    }
    fs.copyFileSync(localSrc, destPath);
    return destPath;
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
      engine: job.engine || null,
      intervalSec: job.intervalSec,
      dedupeThreshold: job.dedupeThreshold,
      maxFrames: job.maxFrames,
      extractedFrameCount: job.extractedFrameCount ?? 0,
      duplicateFramesSkipped: job.duplicateFramesSkipped ?? 0,
      videoDurationSec: job.videoDurationSec ?? null,
      errorCode: job.errorCode || null,
      errorMessage: job.errorMessage || null,
      aiVisionApplied: false,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      completedAt: job.completedAt || null
    };
    await store.putItem({
      [pkAttr]: `USER#${job.userId}`,
      [skAttr]: `VIDEO_JOB#${job.createdAt}#${job.jobId}`,
      entityType: "USER_VIDEO_JOB_INDEX",
      ...summary
    });
    await store.putItem({
      [pkAttr]: `MEDIA#${job.mediaId}`,
      [skAttr]: `VIDEO_JOB#${job.createdAt}#${job.jobId}`,
      entityType: "MEDIA_VIDEO_JOB_INDEX",
      ...summary
    });
    // Zero-Scan worker queue partition: present only while queued, deleted on processing/completion/failure.
    if (job.status === "queued") {
      await store.putItem({
        [pkAttr]: "VIDEO_QUEUE",
        [skAttr]: `JOB#${job.createdAt}#${job.jobId}`,
        entityType: "VIDEO_QUEUE_ITEM",
        jobId: job.jobId,
        mediaId: job.mediaId,
        userId: job.userId,
        createdAt: job.createdAt
      });
    } else {
      await store.deleteItem("VIDEO_QUEUE", `JOB#${job.createdAt}#${job.jobId}`);
    }
  }

  async function attachFrameUrls(frames, userId, baseUrl) {
    return frames.map((f) => ({
      ...f,
      frameImageUrl: signAssetDownloadUrl(f.imageLocation?.key || f.s3Key, userId, baseUrl),
      thumbnailUrl: signAssetDownloadUrl(f.thumbnailLocation?.key || f.thumbS3Key, userId, baseUrl)
    }));
  }

  async function clearPreviousExtractedFrames(mediaId, sessionId) {
    const prev = await store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "EXTRACTED_FRAME#", limit: 500 });
    for (const item of prev) {
      await store.deleteItem(item[pkAttr], item[skAttr]);
    }
    if (sessionId) {
      const sesFrames = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "FRAME#", limit: 500 });
      for (const sf of sesFrames) {
        if (sf.captureSource === "video_keyframe" && (sf.videoId === mediaId || sf.mediaId === mediaId)) {
          await store.deleteItem(sf[pkAttr], sf[skAttr]);
        }
      }
    }
  }

  async function processJob(jobId) {
    const job = await store.getItem(`VIDEO_JOB#${jobId}`, "META");
    if (!job) throw new NotFoundError("Video processing job not found");

    const media = await store.getItem(`MEDIA#${job.mediaId}`, "META");
    if (!media) {
      const failed = {
        ...job,
        status: "failed",
        errorCode: "VIDEO_NOT_FOUND",
        errorMessage: "Original video metadata record no longer exists",
        updatedAt: new Date().toISOString()
      };
      await saveJobRecords(failed);
      return stripDbKeys(failed, pkAttr, skAttr);
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-vidproc-"));
    const framesOutDir = path.join(workDir, "frames");
    const startedAt = new Date().toISOString();

    let runningJob = {
      ...job,
      status: "processing",
      startedAt,
      workerHint: null,
      errorCode: null,
      errorMessage: null,
      updatedAt: startedAt
    };
    await saveJobRecords(runningJob);

    try {
      const inputPath = await materializeVideoToTempFile(media, workDir);
      const extraction = await extractorImpl({
        inputPath,
        outputDir: framesOutDir,
        mimeType: media.mimeType,
        intervalSec: job.intervalSec,
        maxFrames: job.maxFrames,
        dedupeThreshold: job.dedupeThreshold,
        maxSizeBytes: config.security.maxUploadBytes
      });

      // Partial extraction recovery: reuse valid existing extracted frames unless force === true.
      const existingFrames = !job.force
        ? await store.queryByPk(`MEDIA#${media.mediaId}`, { skPrefix: "EXTRACTED_FRAME#", limit: 500 })
        : [];
      const reusedFrameIds = new Set();
      const existingByApproxTs = (tsMs) => existingFrames.find((ef) => {
        if (reusedFrameIds.has(ef.frameId)) return false;
        const hasKeys = Boolean((ef.imageLocation?.key || ef.s3Key) && (ef.thumbnailLocation?.key || ef.thumbS3Key));
        if (!hasKeys) return false;
        if (!useS3()) {
          const fp = localFilePath(ef.imageLocation?.key || ef.s3Key);
          const tp = localFilePath(ef.thumbnailLocation?.key || ef.thumbS3Key);
          if (!fs.existsSync(fp) || !fs.existsSync(tp)) return false;
        }
        return Math.abs(Number(ef.timestampMs ?? Math.round((ef.timestampSec || 0) * 1000)) - Number(tsMs)) <= 250;
      });

      if (job.force) {
        await clearPreviousExtractedFrames(media.mediaId, media.sessionId);
      }

      const savedFrames = [];
      let reusedFrameCount = 0;

      for (const f of extraction.frames) {
        const reusable = !job.force ? existingByApproxTs(f.timestampMs) : null;
        if (reusable) {
          reusedFrameIds.add(reusable.frameId);
          reusedFrameCount += 1;
          savedFrames.push(stripDbKeys(reusable, pkAttr, skAttr));
          runningJob = {
            ...runningJob,
            engine: extraction.engine,
            extractedFrameCount: savedFrames.length,
            reusedFrameCount,
            updatedAt: new Date().toISOString()
          };
          await saveJobRecords(runningJob);
          continue;
        }

        const frameId = `vfr_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
        const frameKey = `users/${media.userId}/frames/${media.mediaId}/${f.frameFile}`;
        const thumbKey = `users/${media.userId}/frames/${media.mediaId}/${f.thumbFile}`;

        const frameBuf = fs.readFileSync(f.framePath);
        const thumbBuf = fs.readFileSync(f.thumbPath);

        // Upload full frame and thumbnail concurrently (safe bounded concurrency = 2)
        const [imageLocation, thumbnailLocation] = await Promise.all([
          persistAssetBytes(frameKey, frameBuf, "image/jpeg"),
          persistAssetBytes(thumbKey, thumbBuf, "image/jpeg")
        ]);

        const tsPadded = String(Math.round(f.timestampSec * 100)).padStart(9, "0");
        const createdAt = new Date().toISOString();
        const aiAnalysis = await runVisualAnalyzers({ frameId, videoId: media.mediaId, timestampSec: f.timestampSec }, visualAnalyzers);

        const frameDoc = {
          [pkAttr]: `MEDIA#${media.mediaId}`,
          [skAttr]: `EXTRACTED_FRAME#${tsPadded}#${frameId}`,
          entityType: "EXTRACTED_FRAME",
          frameId,
          videoId: media.mediaId,
          mediaId: media.mediaId,
          jobId: job.jobId,
          userId: media.userId,
          sessionId: media.sessionId || null,
          index: f.index,
          timestampSec: f.timestampSec,
          timestampMs: f.timestampMs,
          timestampFormatted: f.timestampFormatted,
          imageLocation,
          thumbnailLocation,
          s3Key: frameKey,
          thumbS3Key: thumbKey,
          width: f.width,
          height: f.height,
          frameBytes: f.frameBytes,
          thumbBytes: f.thumbBytes,
          perceptualHash: f.perceptualHash,
          processingStatus: "extracted",
          evidenceSource: "video_frame_extractor",
          extractionEngine: extraction.engine,
          aiVisionApplied: aiAnalysis.aiVisionApplied,
          aiAnalysis,
          createdAt
        };
        await store.putItem(frameDoc);
        savedFrames.push(stripDbKeys(frameDoc, pkAttr, skAttr));

        // Link automatically into Cooking Session Evidence Timeline when video belongs to a session
        if (media.sessionId) {
          const sesTsPadded = String(Math.round(f.timestampSec * 10)).padStart(8, "0");
          await store.putItem({
            [pkAttr]: `SESSION#${media.sessionId}`,
            [skAttr]: `FRAME#${sesTsPadded}#${frameId}`,
            entityType: "EVIDENCE_FRAME",
            frameId,
            sessionId: media.sessionId,
            userId: media.userId,
            stageId: null,
            mediaId: media.mediaId,
            videoId: media.mediaId,
            jobId: job.jobId,
            s3Key: frameKey,
            thumbS3Key: thumbKey,
            imageLocation,
            thumbnailLocation,
            timestampSec: f.timestampSec,
            timestampMs: f.timestampMs,
            captureSource: "video_keyframe",
            evidenceSource: "video_frame_extractor",
            processingStatus: "extracted",
            caption: `Extracted video frame at ${f.timestampFormatted}`,
            visualCues: [],
            cueEvaluation: {
              analysisMode: "video_frame_extraction_only_v1",
              aiVisionApplied: false,
              recognizedCues: [],
              matchedStageCues: [],
              stageCueCoveragePct: null,
              warnings: []
            },
            createdAt,
            updatedAt: createdAt
          });
        }

        // Update live extraction progress & stale-job heartbeat after every frame
        runningJob = {
          ...runningJob,
          engine: extraction.engine,
          extractedFrameCount: savedFrames.length,
          reusedFrameCount,
          updatedAt: new Date().toISOString()
        };
        await saveJobRecords(runningJob);
      }

      const completedAt = new Date().toISOString();
      const completedJob = {
        ...runningJob,
        status: "completed",
        engine: extraction.engine,
        videoDurationSec: extraction.durationSec,
        videoWidth: extraction.width,
        videoHeight: extraction.height,
        videoFps: extraction.fps,
        sampledCount: extraction.sampledCount,
        extractedFrameCount: savedFrames.length,
        reusedFrameCount,
        duplicateFramesSkipped: extraction.duplicateFramesSkipped,
        processingDurationMs: extraction.processingDurationMs,
        aiVisionApplied: false,
        completedAt,
        updatedAt: completedAt
      };
      await saveJobRecords(completedJob);

      // Update MEDIA metadata summary (preserving original video s3Key/status untouched!)
      await store.putItem({
        ...media,
        latestProcessingJobId: job.jobId,
        processingStatus: "completed",
        extractedFrameCount: savedFrames.length,
        videoDurationSec: extraction.durationSec,
        updatedAt: completedAt
      });

      return { ...stripDbKeys(completedJob, pkAttr, skAttr), frames: savedFrames };
    } catch (err) {
      const failedAt = new Date().toISOString();
      const failedJob = {
        ...runningJob,
        status: "failed",
        errorCode: err.code || "VIDEO_PROCESSING_FAILED",
        errorMessage: err.message || "Video frame extraction failed",
        updatedAt: failedAt
      };
      await saveJobRecords(failedJob);
      await store.putItem({
        ...media,
        latestProcessingJobId: job.jobId,
        processingStatus: "failed",
        updatedAt: failedAt
      });
      return stripDbKeys(failedJob, pkAttr, skAttr);
    } finally {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
  }

  return {
    processJob,

    async enqueueProcessing(mediaId, user, body = {}, baseUrl = "") {
      const media = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!media) throw new NotFoundError("Media record not found");
      if (media.userId !== user.userId) throw new ForbiddenError("Not authorized for this media item");
      if (media.kind !== "video") {
        throw new ValidationError("Only uploaded cooking videos can be queued for frame extraction");
      }
      if (media.status !== "uploaded") {
        throw new ConflictError("Video upload must be confirmed before frame extraction can run");
      }

      const data = assertValid({
        intervalSec: validateNumber(body.intervalSec ?? 5, "intervalSec", { min: 0.5, max: 60 }),
        maxFrames: validateNumber(body.maxFrames ?? 24, "maxFrames", { integer: true, min: 1, max: 60 }),
        dedupeThreshold: validateNumber(body.dedupeThreshold ?? 4, "dedupeThreshold", { integer: true, min: 0, max: 16 }),
        mode: validateString(body.mode ?? "auto", "mode", { enumValues: ["auto", "queue_only", "sync"] })
      });
      const force = Boolean(body.force);

      // Check existing jobs for this video (idempotency & preventing duplicate runs)
      const existingJobs = await store.queryByPk(`MEDIA#${mediaId}`, {
        skPrefix: "VIDEO_JOB#",
        limit: 50,
        scanForward: false
      });

      const active = existingJobs.find((j) => j.status === "queued" || j.status === "processing");
      if (active) {
        const fullActive = (await store.getItem(`VIDEO_JOB#${active.jobId}`, "META")) || active;
        const lastBeatMs = Date.parse(fullActive.updatedAt || fullActive.startedAt || fullActive.createdAt || 0);
        const isStale = fullActive.status === "processing" && Number.isFinite(lastBeatMs) && (Date.now() - lastBeatMs) > staleJobTimeoutMs;
        if (isStale) {
          const recoveredAt = new Date().toISOString();
          await saveJobRecords({
            ...fullActive,
            [pkAttr]: `VIDEO_JOB#${fullActive.jobId}`,
            [skAttr]: "META",
            entityType: "VIDEO_JOB",
            status: "failed",
            workerHint: null,
            errorCode: "WORKER_INTERRUPTED",
            errorMessage: "Previous video extraction worker stopped before completion; superseded for retry.",
            updatedAt: recoveredAt
          });
        } else {
          return {
            ...stripDbKeys(fullActive, pkAttr, skAttr),
            alreadyInProgress: true,
            reusedExisting: false
          };
        }
      }

      if (!force) {
        const matchingCompleted = existingJobs.find(
          (j) =>
            j.status === "completed" &&
            Number(j.intervalSec) === data.intervalSec &&
            Number(j.dedupeThreshold) === data.dedupeThreshold &&
            Number(j.maxFrames) === data.maxFrames
        );
        if (matchingCompleted) {
          const fullDone = await store.getItem(`VIDEO_JOB#${matchingCompleted.jobId}`, "META");
          const rawFrames = await store.queryByPk(`MEDIA#${mediaId}`, { skPrefix: "EXTRACTED_FRAME#", limit: 500 });
          const frames = await attachFrameUrls(
            rawFrames.map((f) => stripDbKeys(f, pkAttr, skAttr)),
            user.userId,
            baseUrl
          );
          return {
            ...stripDbKeys(fullDone || matchingCompleted, pkAttr, skAttr),
            reusedExisting: true,
            alreadyInProgress: false,
            frames
          };
        }
      }

      const now = new Date().toISOString();
      const jobId = `vjob_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      const engineInfo = engineDetector();

      const job = {
        [pkAttr]: `VIDEO_JOB#${jobId}`,
        [skAttr]: "META",
        entityType: "VIDEO_JOB",
        jobId,
        mediaId,
        userId: user.userId,
        sessionId: media.sessionId || null,
        fileName: media.fileName || media.mediaId,
        mimeType: media.mimeType,
        sizeBytes: media.sizeBytes,
        status: "queued",
        force,
        engine: engineInfo.activeEngine || null,
        intervalSec: data.intervalSec,
        maxFrames: data.maxFrames,
        dedupeThreshold: data.dedupeThreshold,
        extractedFrameCount: 0,
        duplicateFramesSkipped: 0,
        videoDurationSec: null,
        aiVisionApplied: false,
        workerRequired: Boolean(config.isLambda || !engineInfo.available || data.mode === "queue_only"),
        workerHint: config.isLambda || !engineInfo.available
          ? "Queued for out-of-band video worker (`npm run worker:video`). Lambda does not decode videos inside the 15s API path."
          : null,
        createdAt: now,
        updatedAt: now
      };

      await saveJobRecords(job);
      await store.putItem({
        ...media,
        latestProcessingJobId: jobId,
        processingStatus: "queued",
        updatedAt: now
      });

      // Keep Lambda 15s/256MB request path fast: only run locally when outside Lambda and an engine is available.
      if (!config.isLambda && engineInfo.available && data.mode !== "queue_only") {
        if (data.mode === "sync") {
          const done = await processJob(jobId);
          const withUrls = await attachFrameUrls(done.frames || [], user.userId, baseUrl);
          return { ...done, frames: withUrls, reusedExisting: false, alreadyInProgress: false };
        }
        setImmediate(() => {
          processJob(jobId).catch(() => {});
        });
      }

      return {
        ...stripDbKeys(job, pkAttr, skAttr),
        reusedExisting: false,
        alreadyInProgress: false
      };
    },

    async listJobs(user, query = {}) {
      const { limit, offset } = parsePagination(query);
      const items = await store.queryByPk(`USER#${user.userId}`, {
        skPrefix: "VIDEO_JOB#",
        limit: 200,
        scanForward: false
      });
      const mediaId = query.mediaId ? String(query.mediaId) : null;
      const status = query.status ? String(query.status) : null;

      const filtered = items
        .map((j) => stripDbKeys(j, pkAttr, skAttr))
        .filter((j) => (!mediaId || j.mediaId === mediaId) && (!status || j.status === status));

      const engineInfo = engineDetector();
      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        limit,
        offset,
        engineAvailability: {
          localEngineAvailable: engineInfo.available,
          activeEngine: engineInfo.activeEngine,
          supportedFormats: engineInfo.supportedFormats
        }
      };
    },

    async getJob(jobId, user, baseUrl = "") {
      const job = await store.getItem(`VIDEO_JOB#${jobId}`, "META");
      if (!job) throw new NotFoundError("Video processing job not found");
      if (job.userId !== user.userId) throw new ForbiddenError("Not authorized for this processing job");

      const rawFrames = await store.queryByPk(`MEDIA#${job.mediaId}`, {
        skPrefix: "EXTRACTED_FRAME#",
        limit: 500
      });
      const frames = await attachFrameUrls(
        rawFrames
          .filter((f) => f.jobId === job.jobId || job.status === "completed")
          .map((f) => stripDbKeys(f, pkAttr, skAttr)),
        user.userId,
        baseUrl
      );

      return {
        ...stripDbKeys(job, pkAttr, skAttr),
        frames
      };
    },

    async listVideoFrames(mediaId, user, baseUrl = "") {
      const media = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!media) throw new NotFoundError("Media record not found");
      if (media.userId !== user.userId) throw new ForbiddenError("Not authorized for this media item");

      const rawFrames = await store.queryByPk(`MEDIA#${mediaId}`, {
        skPrefix: "EXTRACTED_FRAME#",
        limit: 500
      });
      const jobs = await store.queryByPk(`MEDIA#${mediaId}`, {
        skPrefix: "VIDEO_JOB#",
        limit: 20,
        scanForward: false
      });

      const frames = await attachFrameUrls(
        rawFrames.map((f) => stripDbKeys(f, pkAttr, skAttr)),
        user.userId,
        baseUrl
      );

      return {
        mediaId,
        fileName: media.fileName || media.mediaId,
        sessionId: media.sessionId || null,
        processingStatus: media.processingStatus || (jobs[0]?.status || "not_started"),
        latestJob: jobs[0] ? stripDbKeys(jobs[0], pkAttr, skAttr) : null,
        aiVisionApplied: false,
        count: frames.length,
        frames
      };
    },

    async handleLocalAssetDownload(token) {
      const claims = verifyShortToken(token, config.auth.jwtSecret);
      if (claims.action !== "asset_download" || !claims.s3Key) {
        throw new UnauthorizedError("Invalid asset download token");
      }
      if (!String(claims.s3Key).startsWith(`users/${claims.sub}/frames/`)) {
        throw new ForbiddenError("Not authorized for this frame asset");
      }
      const target = localFilePath(claims.s3Key);
      if (!fs.existsSync(target)) {
        throw new NotFoundError("Extracted frame image not found on local storage");
      }
      return {
        buffer: fs.readFileSync(target),
        mimeType: "image/jpeg"
      };
    },

    async processQueuedJobs({ limit = 20 } = {}) {
      const queuedItems = await store.queryByPk("VIDEO_QUEUE", {
        skPrefix: "JOB#",
        limit
      });

      const processed = [];
      for (const item of queuedItems) {
        processed.push(await processJob(item.jobId));
      }
      return processed;
    }
  };
}
