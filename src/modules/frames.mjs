import crypto from "node:crypto";
import { stripDbKeys } from "../db/index.mjs";
import { detectEvidenceConflicts, summarizeProvenance } from "../intelligence/multimodal.mjs";
import { NotFoundError, ValidationError } from "../lib/errors.mjs";
import {
  assertValid,
  validateString,
  validateNumber,
  validateStringArray
} from "../lib/validate.mjs";

// Deterministic cue-to-cooking-state matcher.
// shortcut: rule-based visual cue matching; automated CV classification from raw pixels is NOT implemented yet (plug in local ONNX/CLIP classifier later).
const CUE_SIGNALS = {
  oil_separation: { meaning: "Masala is properly bhuna (tel chhodna)", readiness: "ready_for_next_stage" },
  golden_brown: { meaning: "Onions/aromatics caramelized well", readiness: "optimal" },
  translucent: { meaning: "Onions softened; continue if deeper base needed", readiness: "in_progress" },
  mustard_splutter: { meaning: "Oil is at right tadka temperature", readiness: "ready_for_spices" },
  bubbling_simmer: { meaning: "Gentle simmer active", readiness: "optimal" },
  rapid_boil: { meaning: "High heat boil — watch for curdling or sticking", readiness: "caution" },
  charred_spots: { meaning: "Scorching detected — lower heat or rescue immediately", readiness: "warning" },
  curdled_texture: { meaning: "Dairy/gravy splitting detected — trigger Recipe Rescue", readiness: "warning" },
  thickened_glossy: { meaning: "Gravy reduced and emulsified", readiness: "optimal" },
  watery_separation: { meaning: "Needs further reduction or thickening", readiness: "in_progress" }
};

export function evaluateFrameCues(visualCues = [], expectedStageCues = []) {
  const normalized = visualCues.map((c) => c.toLowerCase().trim());
  const matchedExpected = expectedStageCues.filter((ec) =>
    normalized.some((vc) => vc === ec.toLowerCase() || vc.includes(ec.toLowerCase()))
  );
  const warnings = normalized
    .filter((c) => CUE_SIGNALS[c]?.readiness === "warning" || CUE_SIGNALS[c]?.readiness === "caution")
    .map((c) => ({ cue: c, ...CUE_SIGNALS[c] }));
  const recognized = normalized
    .filter((c) => CUE_SIGNALS[c])
    .map((c) => ({ cue: c, ...CUE_SIGNALS[c] }));

  return {
    analysisMode: "deterministic_cue_rules_v1",
    aiVisionApplied: false,
    recognizedCues: recognized,
    matchedStageCues: matchedExpected,
    stageCueCoveragePct: expectedStageCues.length > 0
      ? Math.round((matchedExpected.length / expectedStageCues.length) * 100)
      : null,
    warnings
  };
}

export function buildEvidenceTimeline({ session, stages = [], frames = [], observations = [], rescues = [] }) {
  const sessionStartMs = Date.parse(session.startedAt || session.createdAt) || 0;
  const toOffsetSec = (iso) => {
    if (!iso || !sessionStartMs) return 0;
    return Math.max(0, Math.round((Date.parse(iso) - sessionStartMs) / 1000));
  };

  const events = [
    {
      type: "session_started",
      timestampSec: 0,
      occurredAt: session.startedAt,
      title: `Started cooking: ${session.title}`,
      details: { recipeId: session.recipeId, servings: session.servings, dishType: session.dishType }
    }
  ];

  const stageById = new Map(stages.map((s) => [s.stageId, s]));

  for (const st of stages) {
    if (st.startedAt) {
      events.push({
        type: "stage_started",
        timestampSec: toOffsetSec(st.startedAt),
        occurredAt: st.startedAt,
        stageId: st.stageId,
        title: `Stage ${st.order}: ${st.name}`,
        details: { heatLevel: st.heatLevel, expectedDurationSec: st.expectedDurationSec }
      });
    }
    if (st.completedAt) {
      events.push({
        type: "stage_completed",
        timestampSec: toOffsetSec(st.completedAt),
        occurredAt: st.completedAt,
        stageId: st.stageId,
        title: `Completed stage ${st.order}: ${st.name}`,
        details: {
          actualDurationSec: st.actualDurationSec,
          expectedDurationSec: st.expectedDurationSec,
          confirmedCues: st.confirmedCues || []
        }
      });
    }
  }

  for (const f of frames) {
    events.push({
      type: "evidence_frame",
      timestampSec: f.timestampSec ?? toOffsetSec(f.createdAt),
      occurredAt: f.createdAt,
      stageId: f.stageId,
      frameId: f.frameId,
      mediaId: f.mediaId,
      title: f.caption || `Evidence frame (${f.captureSource})`,
      details: {
        stageName: f.stageId ? stageById.get(f.stageId)?.name || null : null,
        visualCues: f.visualCues || [],
        warnings: f.cueEvaluation?.warnings || [],
        stageCueCoveragePct: f.cueEvaluation?.stageCueCoveragePct ?? null
      }
    });
  }

  for (const obs of observations) {
    events.push({
      type: `observation:${obs.modality}`,
      timestampSec: obs.timestampSec ?? toOffsetSec(obs.createdAt),
      occurredAt: obs.createdAt,
      stageId: obs.stageId,
      observationId: obs.observationId,
      provenanceClass: obs.provenanceClass,
      title: obs.payload?.text || `Observation (${obs.modality})`,
      details: {
        modality: obs.modality,
        source: obs.source,
        evidenceQuality: obs.evidenceQuality,
        confidence: obs.confidence,
        modelId: obs.modelId,
        payload: obs.payload
      }
    });
  }

  const sessionRescues = rescues.filter((r) => r.sessionId === session.sessionId);
  for (const r of sessionRescues) {
    events.push({
      type: "rescue_triggered",
      timestampSec: toOffsetSec(r.createdAt),
      occurredAt: r.createdAt,
      stageId: r.stageId,
      rescueId: r.rescueId,
      title: `Recipe Rescue: ${r.problemKey}`,
      details: { urgency: r.urgency, appliedFixId: r.appliedFixId || r.topFixId, worked: r.worked }
    });
  }

  if (session.endedAt) {
    events.push({
      type: "session_completed",
      timestampSec: session.actualDurationSec ?? toOffsetSec(session.endedAt),
      occurredAt: session.endedAt,
      title: `Session ${session.status}`,
      details: { actualDurationSec: session.actualDurationSec, ratings: session.ratings }
    });
  }

  events.sort((a, b) => a.timestampSec - b.timestampSec || String(a.occurredAt || "").localeCompare(String(b.occurredAt || "")));

  const stageSummaries = stages.map((st) => {
    const stFrames = frames.filter((f) => f.stageId === st.stageId);
    const warnings = stFrames.flatMap((f) => f.cueEvaluation?.warnings || []);
    return {
      stageId: st.stageId,
      order: st.order,
      name: st.name,
      status: st.status,
      heatLevel: st.heatLevel,
      expectedDurationSec: st.expectedDurationSec,
      actualDurationSec: st.actualDurationSec,
      frameCount: stFrames.length,
      warningCount: warnings.length,
      confirmedCues: st.confirmedCues || [],
      expectedCues: st.expectedCues || []
    };
  });

  const completedCount = stages.filter((s) => s.status === "completed" || s.status === "skipped").length;
  const conflicts = detectEvidenceConflicts(observations, stages, frames);

  return {
    sessionId: session.sessionId,
    title: session.title,
    status: session.status,
    aiVisionApplied: false,
    stats: {
      totalEvents: events.length,
      totalFrames: frames.length,
      totalObservations: observations.length,
      warningFrames: frames.filter((f) => (f.cueEvaluation?.warnings || []).length > 0).length,
      totalRescues: sessionRescues.length,
      conflictsCount: conflicts.length,
      progressPct: stages.length > 0 ? Math.round((completedCount / stages.length) * 100) : 0
    },
    provenanceSummary: summarizeProvenance(observations),
    conflicts,
    stageSummaries,
    events
  };
}

export function createFramesModule({ store, config, sessionsModule }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  async function findFrame(sessionId, frameId) {
    const frames = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "FRAME#", limit: 500 });
    const frame = frames.find((f) => f.frameId === frameId);
    if (!frame) throw new NotFoundError("Evidence frame not found in this session");
    return frame;
  }

  return {
    async create(sessionId, user, body) {
      await sessionsModule.getOwnedSession(sessionId, user.userId);

      const data = assertValid({
        mediaId: validateString(body.mediaId, "mediaId", { max: 64 }),
        stageId: validateString(body.stageId, "stageId", { max: 64 }),
        timestampSec: validateNumber(body.timestampSec ?? 0, "timestampSec", { min: 0, max: 86400 }),
        caption: validateString(body.caption, "caption", { max: 500 }),
        visualCues: validateStringArray(body.visualCues ?? [], "visualCues", { maxItems: 20, maxItemLen: 60 }),
        captureSource: validateString(body.captureSource ?? "manual_photo", "captureSource", {
          enumValues: ["manual_photo", "video_keyframe", "stage_checkpoint"]
        })
      });

      let s3Key = null;
      if (data.mediaId) {
        const media = await store.getItem(`MEDIA#${data.mediaId}`, "META");
        if (!media || media.userId !== user.userId) {
          throw new ValidationError("Referenced mediaId not found or not owned by user");
        }
        s3Key = media.s3Key;
      }

      let expectedStageCues = [];
      if (data.stageId) {
        const stages = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 });
        const stage = stages.find((s) => s.stageId === data.stageId);
        if (!stage) {
          throw new ValidationError("Referenced stageId does not belong to this session");
        }
        expectedStageCues = stage.expectedCues || [];
      }

      const cueEvaluation = evaluateFrameCues(data.visualCues, expectedStageCues);
      const now = new Date().toISOString();
      const frameId = `frm_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const tsPadded = String(Math.round(data.timestampSec * 10)).padStart(8, "0");

      const frame = {
        [pkAttr]: `SESSION#${sessionId}`,
        [skAttr]: `FRAME#${tsPadded}#${frameId}`,
        entityType: "EVIDENCE_FRAME",
        frameId,
        sessionId,
        userId: user.userId,
        stageId: data.stageId || null,
        mediaId: data.mediaId || null,
        s3Key,
        timestampSec: data.timestampSec,
        captureSource: data.captureSource,
        caption: data.caption || "",
        visualCues: data.visualCues,
        cueEvaluation,
        createdAt: now,
        updatedAt: now
      };

      await store.putItem(frame);
      return stripDbKeys(frame, pkAttr, skAttr);
    },

    async list(sessionId, user, query = {}) {
      await sessionsModule.getOwnedSession(sessionId, user.userId);
      const frames = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "FRAME#", limit: 500 });
      const stageId = query.stageId ? String(query.stageId) : null;

      const items = frames
        .filter((f) => !stageId || f.stageId === stageId)
        .map((f) => stripDbKeys(f, pkAttr, skAttr));

      return { sessionId, count: items.length, frames: items };
    },

    async timeline(sessionId, user) {
      const session = await sessionsModule.getOwnedSession(sessionId, user.userId);
      const [stages, frames, observations, rescues] = await Promise.all([
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 }),
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "FRAME#", limit: 500 }),
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "OBS#", limit: 500 }),
        store.queryByPk(`USER#${user.userId}`, { skPrefix: "RESCUE#", limit: 200 })
      ]);

      return buildEvidenceTimeline({
        session: stripDbKeys(session, pkAttr, skAttr),
        stages: stages.map((s) => stripDbKeys(s, pkAttr, skAttr)),
        frames: frames.map((f) => stripDbKeys(f, pkAttr, skAttr)),
        observations: observations.map((o) => stripDbKeys(o, pkAttr, skAttr)),
        rescues: rescues.map((r) => stripDbKeys(r, pkAttr, skAttr))
      });
    },

    async update(sessionId, frameId, user, body) {
      await sessionsModule.getOwnedSession(sessionId, user.userId);
      const existing = await findFrame(sessionId, frameId);

      const data = assertValid({
        caption: validateString(body.caption, "caption", { max: 500 }),
        visualCues: validateStringArray(body.visualCues, "visualCues", { maxItems: 20, maxItemLen: 60 }),
        stageId: validateString(body.stageId, "stageId", { max: 64 })
      });

      const visualCues = data.visualCues ?? existing.visualCues;
      const stageId = data.stageId ?? existing.stageId;

      let expectedStageCues = [];
      if (stageId) {
        const stages = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 });
        const stage = stages.find((s) => s.stageId === stageId);
        if (!stage) throw new ValidationError("Referenced stageId does not belong to this session");
        expectedStageCues = stage.expectedCues || [];
      }

      const updated = {
        ...existing,
        ...(data.caption !== undefined ? { caption: data.caption } : {}),
        stageId,
        visualCues,
        cueEvaluation: evaluateFrameCues(visualCues, expectedStageCues),
        updatedAt: new Date().toISOString()
      };

      await store.putItem(updated);
      return stripDbKeys(updated, pkAttr, skAttr);
    },

    async remove(sessionId, frameId, user) {
      await sessionsModule.getOwnedSession(sessionId, user.userId);
      const existing = await findFrame(sessionId, frameId);
      await store.deleteItem(existing[pkAttr], existing[skAttr]);
      return { deleted: true, frameId, sessionId };
    }
  };
}
