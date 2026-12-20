import crypto from "node:crypto";
import { stripDbKeys } from "../db/index.mjs";
import { ValidationError } from "../lib/errors.mjs";
import { assertValid, validateString, validateNumber } from "../lib/validate.mjs";

export const MODALITIES = [
  "speech_transcript",
  "video_frame",
  "image_observation",
  "utensil_gesture",
  "ingredient_measurement",
  "stage_timestamp"
];

export const PROVENANCE_CLASSES = [
  "observed_fact",
  "user_entered",
  "model_prediction"
];

export const EVIDENCE_QUALITIES = ["high", "medium", "low"];

const QUALITY_WEIGHT = { high: 1.0, medium: 0.75, low: 0.45 };

// Deterministic cross-modality conflict detector.
// Identifies contradictions across speech transcripts, heat settings, visual cues, and measurements.
export function detectEvidenceConflicts(observations = [], stages = [], frames = []) {
  const conflicts = [];

  const allFrames = [
    ...frames.map((f) => ({
      id: f.frameId,
      stageId: f.stageId,
      cues: (f.visualCues || []).map((c) => c.toLowerCase()),
      provenanceClass: "observed_fact"
    })),
    ...observations
      .filter((o) => o.modality === "video_frame" || o.modality === "image_observation")
      .map((o) => ({
        id: o.observationId,
        stageId: o.stageId,
        cues: (Array.isArray(o.payload?.visualCues) ? o.payload.visualCues : []).map((c) => String(c).toLowerCase()),
        provenanceClass: o.provenanceClass
      }))
  ];

  const transcripts = observations.filter((o) => o.modality === "speech_transcript");
  const stageById = new Map(stages.map((s) => [s.stageId, s]));

  // 1. Speech heat mentions vs stage heatLevel
  for (const obs of transcripts) {
    const text = String(obs.payload?.text || "").toLowerCase();
    const stage = obs.stageId ? stageById.get(obs.stageId) : null;
    if (!stage) continue;

    const saysLowHeat = /\b(sim|low flame|dheemi|off|gas band)\b/.test(text);
    const saysHighHeat = /\b(high flame|full gas|tez aanch|high heat)\b/.test(text);

    if (saysLowHeat && (stage.heatLevel === "high" || stage.heatLevel === "medium_high")) {
      conflicts.push({
        type: "heat_transcript_mismatch",
        severity: "medium",
        stageId: stage.stageId,
        evidenceIds: [obs.observationId, stage.stageId],
        description: `Transcript mentions low/sim heat ("${text.slice(0, 80)}") while stage "${stage.name}" heatLevel is "${stage.heatLevel}".`
      });
    } else if (saysHighHeat && (stage.heatLevel === "sim" || stage.heatLevel === "low" || stage.heatLevel === "off")) {
      conflicts.push({
        type: "heat_transcript_mismatch",
        severity: "medium",
        stageId: stage.stageId,
        evidenceIds: [obs.observationId, stage.stageId],
        description: `Transcript mentions high heat ("${text.slice(0, 80)}") while stage "${stage.name}" heatLevel is "${stage.heatLevel}".`
      });
    }
  }

  // 2. Visual warning cues vs heatLevel=off or conflicting visual states on same stage
  for (const fr of allFrames) {
    const stage = fr.stageId ? stageById.get(fr.stageId) : null;
    if (stage && stage.heatLevel === "off" && fr.cues.some((c) => ["rapid_boil", "mustard_splutter", "charred_spots"].includes(c))) {
      conflicts.push({
        type: "heat_visual_mismatch",
        severity: "high",
        stageId: stage.stageId,
        evidenceIds: [fr.id, stage.stageId],
        description: `Active thermal visual cue (${fr.cues.join(", ")}) recorded while stage heatLevel is "off".`
      });
    }
    if (fr.cues.includes("watery_separation") && fr.cues.includes("thickened_glossy")) {
      conflicts.push({
        type: "contradictory_visual_cues",
        severity: "medium",
        stageId: fr.stageId || null,
        evidenceIds: [fr.id],
        description: "Same observation contains contradictory visual cues: watery_separation and thickened_glossy."
      });
    }
  }

  // 3. Conflicting ingredient measurements for the same ingredient within the same stage
  const measByKey = new Map();
  for (const obs of observations) {
    if (obs.modality !== "ingredient_measurement" && obs.modality !== "utensil_gesture") continue;
    const ing = String(obs.payload?.ingredient || "").toLowerCase().trim();
    const grams = Number(obs.payload?.estimatedGrams ?? obs.payload?.grams);
    if (!ing || !Number.isFinite(grams) || grams <= 0) continue;
    const key = `${obs.stageId || "session"}:${ing}`;
    const prev = measByKey.get(key);
    if (prev) {
      const ratio = Math.max(prev.grams, grams) / Math.min(prev.grams, grams);
      if (ratio >= 2.0) {
        conflicts.push({
          type: "measurement_discrepancy",
          severity: "medium",
          stageId: obs.stageId || null,
          evidenceIds: [prev.id, obs.observationId],
          description: `Measurements for "${ing}" diverge by ${ratio.toFixed(1)}x (${prev.grams}g vs ${grams}g).`
        });
      }
    } else {
      measByKey.set(key, { id: obs.observationId, grams });
    }
  }

  return conflicts;
}

export function summarizeProvenance(observations = []) {
  const byClass = { observed_fact: 0, user_entered: 0, model_prediction: 0 };
  const byModality = {};
  let qualitySum = 0;

  for (const obs of observations) {
    if (byClass[obs.provenanceClass] !== undefined) byClass[obs.provenanceClass] += 1;
    byModality[obs.modality] = (byModality[obs.modality] || 0) + 1;
    qualitySum += QUALITY_WEIGHT[obs.evidenceQuality] ?? 0.7;
  }

  return {
    totalObservations: observations.length,
    byProvenanceClass: byClass,
    byModality,
    averageEvidenceQualityScore: observations.length > 0
      ? Number((qualitySum / observations.length).toFixed(2))
      : null
  };
}

export function createMultimodalModule({ store, config, sessionsModule }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  return {
    async record(sessionId, user, body) {
      await sessionsModule.getOwnedSession(sessionId, user.userId);

      const data = assertValid({
        modality: validateString(body.modality, "modality", { required: true, enumValues: MODALITIES }),
        provenanceClass: validateString(body.provenanceClass, "provenanceClass", {
          required: true,
          enumValues: PROVENANCE_CLASSES
        }),
        source: validateString(body.source ?? "cook_input", "source", { min: 2, max: 80 }),
        stageId: validateString(body.stageId, "stageId", { max: 64 }),
        mediaId: validateString(body.mediaId, "mediaId", { max: 64 }),
        timestampSec: validateNumber(body.timestampSec ?? 0, "timestampSec", { min: 0, max: 86400 }),
        evidenceQuality: validateString(body.evidenceQuality ?? "medium", "evidenceQuality", {
          enumValues: EVIDENCE_QUALITIES
        }),
        confidence: validateNumber(body.confidence, "confidence", { min: 0, max: 1 }),
        modelId: validateString(body.modelId, "modelId", { max: 80 })
      });

      if (!body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) {
        throw new ValidationError("payload must be a non-empty JSON object");
      }

      // Guard against claiming model_prediction without a modelId
      if (data.provenanceClass === "model_prediction" && !data.modelId) {
        throw new ValidationError("modelId is required when provenanceClass is model_prediction");
      }
      // Guard against falsely marking manual input as visually detected observed_fact
      if (data.source === "manual_entry" && data.provenanceClass === "observed_fact") {
        throw new ValidationError("manual_entry observations must use provenanceClass=user_entered, not observed_fact");
      }

      if (data.stageId) {
        const stages = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 });
        if (!stages.some((s) => s.stageId === data.stageId)) {
          throw new ValidationError("Referenced stageId does not belong to this session");
        }
      }
      if (data.mediaId) {
        const media = await store.getItem(`MEDIA#${data.mediaId}`, "META");
        if (!media || media.userId !== user.userId) {
          throw new ValidationError("Referenced mediaId not found or not owned by user");
        }
      }

      const now = new Date().toISOString();
      const observationId = `obs_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const tsPadded = String(Math.round(data.timestampSec * 10)).padStart(8, "0");

      const record = {
        [pkAttr]: `SESSION#${sessionId}`,
        [skAttr]: `OBS#${tsPadded}#${observationId}`,
        entityType: "MULTIMODAL_OBSERVATION",
        observationId,
        sessionId,
        userId: user.userId,
        modality: data.modality,
        provenanceClass: data.provenanceClass,
        source: data.source,
        stageId: data.stageId || null,
        mediaId: data.mediaId || null,
        timestampSec: data.timestampSec,
        evidenceQuality: data.evidenceQuality,
        confidence: data.confidence ?? (data.provenanceClass === "observed_fact" ? 0.95 : 0.75),
        modelId: data.modelId || null,
        payload: body.payload,
        createdAt: now
      };

      await store.putItem(record);
      return stripDbKeys(record, pkAttr, skAttr);
    },

    async list(sessionId, user, query = {}) {
      await sessionsModule.getOwnedSession(sessionId, user.userId);
      const [obsRaw, stages, frames] = await Promise.all([
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "OBS#", limit: 500 }),
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 }),
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "FRAME#", limit: 500 })
      ]);

      const modality = query.modality ? String(query.modality) : null;
      const provenanceClass = query.provenanceClass ? String(query.provenanceClass) : null;
      const stageId = query.stageId ? String(query.stageId) : null;

      const allObs = obsRaw.map((o) => stripDbKeys(o, pkAttr, skAttr));
      const filtered = allObs.filter((o) =>
        (!modality || o.modality === modality) &&
        (!provenanceClass || o.provenanceClass === provenanceClass) &&
        (!stageId || o.stageId === stageId)
      );

      const conflicts = detectEvidenceConflicts(
        allObs,
        stages.map((s) => stripDbKeys(s, pkAttr, skAttr)),
        frames.map((f) => stripDbKeys(f, pkAttr, skAttr))
      );

      return {
        sessionId,
        count: filtered.length,
        provenanceSummary: summarizeProvenance(filtered),
        conflicts,
        observations: filtered
      };
    }
  };
}
