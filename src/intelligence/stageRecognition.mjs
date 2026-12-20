import { assertValid, validateString, validateNumber, validateStringArray } from "../lib/validate.mjs";

export const CANONICAL_STAGES = [
  "preparation",
  "heating",
  "tempering",
  "mixing",
  "simmering",
  "roasting",
  "finishing"
];

const HEAT_LEVELS = ["off", "sim", "low", "medium", "medium_high", "high"];

// Explainable rule weights per canonical stage.
const STAGE_RULES = {
  preparation: {
    transcriptPatterns: [/\b(rinse|wash|soak|chop|slice|dice|knead|grate|peel|grind|paste|pat|thapne|bhigo|dhona|kaat)\b/i],
    visualCues: ["raw_ingredients", "soft_separate_grains", "crack_free_edges", "aromatics_ready"],
    utensils: ["colander", "parat", "chopping_board", "mixer", "sil_batta"],
    heatLevels: ["off"]
  },
  heating: {
    transcriptPatterns: [/\b(preheat|heat oil|warm oil|heat pan|boil water|garam karo|tel garam|tawa garam)\b/i],
    visualCues: ["shimmering_oil", "pan_steaming", "rapid_boil"],
    utensils: ["kadhai", "tawa", "pot", "saucepan"],
    heatLevels: ["medium", "medium_high", "high"]
  },
  tempering: {
    transcriptPatterns: [/\b(tadka|fodni|phodni|chhonk|baghar|splutter|crackle|rai|jeera|hing|curry leaves|mustard)\b/i],
    visualCues: ["mustard_splutter", "cumin_crackle", "aroma_bloomed"],
    utensils: ["tadka_pan", "kadhai"],
    heatLevels: ["low", "medium", "medium_high"]
  },
  mixing: {
    transcriptPatterns: [/\b(mix|stir|fold|whisk|combine|slurry|toss|milao|chalao|phent)\b/i],
    visualCues: ["translucent", "batter_smooth", "even_coating"],
    utensils: ["whisk", "spatula", "kadhai", "bowl"],
    heatLevels: ["off", "sim", "low", "medium"]
  },
  simmering: {
    transcriptPatterns: [/\b(simmer|sim pe|dheemi|cover|dum|steam|reduce|soften|gal|ubal|paka|thickening)\b/i],
    visualCues: ["bubbling_simmer", "steam_wisp", "thickened_glossy", "watery_separation", "kaccha_pan_nikalna"],
    utensils: ["pot", "kadhai", "pressure_cooker", "handi"],
    heatLevels: ["sim", "low"]
  },
  roasting: {
    transcriptPatterns: [/\b(bhun|bhunna|bhunai|roast|saute|caramelize|brown|tel chhod|kaccha pan|puff|seko|tawa roast)\b/i],
    visualCues: ["oil_separation", "golden_brown", "surface_matte", "full_puff", "charred_spots", "kaccha_pan_nikalna"],
    utensils: ["kadhai", "tawa", "skillet"],
    heatLevels: ["low", "medium", "medium_high", "high"]
  },
  finishing: {
    transcriptPatterns: [/\b(garnish|coriander|dhaniya|lemon|nimbu|serve|rest|kasuri methi|dhaungar|ghee drizzle|plate|sev|coconut)\b/i],
    visualCues: ["fluffy_separate", "garnished", "glossy_finish"],
    utensils: ["serving_bowl", "plate", "thali"],
    heatLevels: ["off", "sim"]
  }
};

// Natural transition priors in Indian cooking (soft tie-breaker only, never overrides strong direct evidence).
const TRANSITION_NEXT = {
  preparation: ["heating", "mixing", "tempering"],
  heating: ["tempering", "roasting", "mixing"],
  tempering: ["roasting", "mixing", "simmering"],
  mixing: ["simmering", "roasting", "finishing"],
  roasting: ["simmering", "mixing", "finishing"],
  simmering: ["finishing", "tempering"],
  finishing: ["finishing"]
};

// Built-in deterministic rule engine conforming to the pluggable StageRecognizer interface.
export const deterministicStageRecognizer = {
  id: "stage_rules_v1",
  kind: "deterministic_rules",
  modalities: ["speech_transcript", "image_observation", "video_frame", "stage_timestamp", "utensil_gesture"],
  usesNeuralModel: false,
  analyze(input) {
    return recognizeCookingStage(input);
  }
};

// Pluggable registry allowing future local ONNX/CLIP/Whisper adapters while always keeping deterministic fallback.
export function createStageRecognizerRegistry() {
  const models = new Map([[deterministicStageRecognizer.id, deterministicStageRecognizer]]);

  return {
    register(adapter) {
      if (!adapter || !adapter.id || typeof adapter.analyze !== "function") {
        throw new Error("Stage recognizer adapter must provide id and analyze(input)");
      }
      models.set(adapter.id, adapter);
    },
    list() {
      return [...models.values()].map((m) => ({
        id: m.id,
        kind: m.kind,
        modalities: m.modalities,
        usesNeuralModel: Boolean(m.usesNeuralModel),
        status: "active"
      }));
    },
    get(id = "stage_rules_v1") {
      return models.get(id) || deterministicStageRecognizer;
    }
  };
}

export function recognizeCookingStage({
  transcript = "",
  stageName = "",
  instruction = "",
  visualCues = [],
  heatLevel = null,
  utensil = null,
  previousStage = null,
  elapsedSec = null,
  evidenceQuality = "medium"
} = {}) {
  const combinedText = `${stageName} ${instruction} ${transcript}`.trim();
  const normalizedCues = visualCues.map((c) => String(c).toLowerCase().trim()).filter(Boolean);
  const normalizedHeat = heatLevel ? String(heatLevel).toLowerCase().trim() : null;
  const normalizedUtensil = utensil ? String(utensil).toLowerCase().trim() : null;

  const scores = {};
  const reasonsByStage = {};
  for (const st of CANONICAL_STAGES) {
    scores[st] = 0;
    reasonsByStage[st] = [];
  }

  let signalCount = 0;

  for (const [stage, rule] of Object.entries(STAGE_RULES)) {
    // 1. Visual cues (strongest observed signal: +35 each)
    for (const cue of normalizedCues) {
      if (rule.visualCues.includes(cue)) {
        scores[stage] += 35;
        signalCount += 1;
        reasonsByStage[stage].push(`visual cue "${cue}" matches ${stage}`);
      }
    }
    // 2. Explicit stageName (+20) and transcript/instruction terminology (+30)
    if (stageName && rule.transcriptPatterns.some((rx) => rx.test(stageName))) {
      scores[stage] += 20;
      signalCount += 1;
      reasonsByStage[stage].push(`stage name "${stageName}" explicitly indicates ${stage}`);
    }
    if (combinedText && rule.transcriptPatterns.some((rx) => rx.test(combinedText))) {
      scores[stage] += 30;
      signalCount += 1;
      reasonsByStage[stage].push(`text/transcript terminology matches ${stage}`);
    }
    // 3. Utensil context (+15)
    if (normalizedUtensil && rule.utensils.includes(normalizedUtensil)) {
      scores[stage] += 15;
      signalCount += 1;
      reasonsByStage[stage].push(`utensil "${normalizedUtensil}" commonly used in ${stage}`);
    }
    // 4. Heat level alignment (+12)
    if (normalizedHeat && rule.heatLevels.includes(normalizedHeat)) {
      scores[stage] += 12;
      reasonsByStage[stage].push(`heatLevel "${normalizedHeat}" fits ${stage}`);
    }
    // 5. Transition prior (+6)
    if (previousStage && TRANSITION_NEXT[previousStage]?.includes(stage)) {
      scores[stage] += 6;
      reasonsByStage[stage].push(`natural transition after ${previousStage}`);
    }
  }

  // Conflict detection
  const conflicts = [];
  if (normalizedHeat === "off" && normalizedCues.some((c) => ["mustard_splutter", "rapid_boil", "oil_separation", "charred_spots"].includes(c))) {
    conflicts.push("Active thermal visual cue reported while heatLevel is off");
  }
  if (normalizedHeat === "high" && /\b(sim|dheemi|dum|rest|garnish)\b/i.test(combinedText)) {
    conflicts.push("Transcript indicates low-heat/finishing action while heatLevel is high");
  }

  const ranked = CANONICAL_STAGES
    .map((stage) => ({ stage, score: scores[stage], reasons: reasonsByStage[stage] }))
    .sort((a, b) => b.score - a.score);

  const top = ranked[0];
  const runnerUp = ranked[1];

  // Missing evidence -> return uncertain low-confidence result rather than hallucinating precision
  if (signalCount === 0 && !normalizedHeat) {
    return {
      modelId: "stage_rules_v1",
      modelType: "deterministic_rules",
      usesNeuralModel: false,
      provenanceClass: "model_prediction",
      predictedStage: "unknown",
      confidence: 0.15,
      confidenceBand: "low",
      lowConfidence: true,
      conflicts,
      candidates: [],
      explanation: ["Insufficient multimodal observations (provide visualCues, transcript, utensil, or heatLevel)."]
    };
  }

  const margin = top.score - (runnerUp?.score || 0);
  const qualityFactor = evidenceQuality === "high" ? 1.0 : evidenceQuality === "low" ? 0.72 : 0.88;
  let rawConf = Math.min(0.92, (0.35 + Math.min(0.42, top.score / 110) + Math.min(0.18, margin / 80)) * qualityFactor);

  if (conflicts.length > 0) {
    rawConf = Math.max(0.2, rawConf - conflicts.length * 0.2);
  }
  if (signalCount === 0) {
    // Heat-only inference is inherently ambiguous
    rawConf = Math.min(rawConf, 0.42);
  }

  const confidence = Number(rawConf.toFixed(2));
  const confidenceBand = confidence >= 0.75 ? "high" : confidence >= 0.5 ? "medium" : "low";

  return {
    modelId: "stage_rules_v1",
    modelType: "deterministic_rules",
    usesNeuralModel: false,
    provenanceClass: "model_prediction",
    predictedStage: top.score > 0 ? top.stage : "unknown",
    confidence,
    confidenceBand,
    lowConfidence: confidence < 0.55 || conflicts.length > 0,
    conflicts,
    candidates: ranked.filter((r) => r.score > 0).slice(0, 3).map((r) => ({
      stage: r.stage,
      score: r.score,
      reasons: r.reasons
    })),
    explanation: [
      ...(top.reasons.length > 0 ? top.reasons : ["Weak signal match"]),
      ...(elapsedSec !== null ? [`elapsedSec observed: ${elapsedSec}s`] : []),
      ...(conflicts.length > 0 ? [`Confidence reduced due to ${conflicts.length} signal conflict(s)`] : [])
    ]
  };
}

export function createStageRecognitionModule() {
  const registry = createStageRecognizerRegistry();

  return {
    registry,

    listModels() {
      return {
        canonicalStages: CANONICAL_STAGES,
        models: registry.list(),
        futureModelSlots: [
          {
            slot: "video_frame_classifier",
            recommendedOpenSourceModel: "MobileNetV3-Small / OpenCLIP ViT-B-32 (ONNX INT8)",
            status: "interface_ready_not_installed",
            fallback: "stage_rules_v1"
          },
          {
            slot: "speech_asr_adapter",
            recommendedOpenSourceModel: "whisper.cpp tiny/base (ggml quantized)",
            status: "interface_ready_not_installed",
            fallback: "stage_rules_v1"
          }
        ]
      };
    },

    recognize(body) {
      const data = assertValid({
        transcript: validateString(body.transcript, "transcript", { max: 2000 }),
        stageName: validateString(body.stageName, "stageName", { max: 160 }),
        instruction: validateString(body.instruction, "instruction", { max: 1500 }),
        visualCues: validateStringArray(body.visualCues ?? [], "visualCues", { maxItems: 20, maxItemLen: 60 }),
        heatLevel: validateString(body.heatLevel, "heatLevel", { enumValues: HEAT_LEVELS }),
        utensil: validateString(body.utensil, "utensil", { max: 60 }),
        previousStage: validateString(body.previousStage, "previousStage", { enumValues: CANONICAL_STAGES }),
        elapsedSec: validateNumber(body.elapsedSec, "elapsedSec", { min: 0, max: 86400 }),
        evidenceQuality: validateString(body.evidenceQuality ?? "medium", "evidenceQuality", {
          enumValues: ["high", "medium", "low"]
        }),
        modelId: validateString(body.modelId ?? "stage_rules_v1", "modelId", { max: 64 })
      });

      const adapter = registry.get(data.modelId);
      return adapter.analyze(data);
    }
  };
}
