import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { estimateGestureQuantity } from "../src/modules/gestureIntelligence.mjs";
import {
  CANONICAL_STAGES,
  recognizeCookingStage,
  createStageRecognizerRegistry
} from "../src/intelligence/stageRecognition.mjs";
import { detectEvidenceConflicts, summarizeProvenance } from "../src/intelligence/multimodal.mjs";
import {
  buildReferencePatternSignature,
  compareSessionToReference
} from "../src/modules/cookingTwin.mjs";
import { diagnoseCookingProblem } from "../src/modules/recipeRescue.mjs";
import { createApp } from "../src/app.mjs";
import { loadConfig } from "../src/config.mjs";

test("gesture-to-quantity v2: provenance honesty, utensil/reference anchoring, and uncertainty scaling", () => {
  // Manual input NEVER claims visuallyDetected=true
  const manual = estimateGestureQuantity({
    gesture: "mutthi",
    ingredient: "poha",
    count: 2,
    handSize: "small",
    inputSource: "manual_entry",
    evidenceQuality: "medium"
  });
  assert.equal(manual.visuallyDetected, false);
  assert.equal(manual.visionInferenceOnServer, false);
  assert.equal(manual.provenance.provenanceClass, "user_entered");
  assert.equal(manual.unit, "g");
  assert.ok(manual.uncertaintyRange.min < manual.estimatedQuantity);
  assert.ok(manual.uncertaintyRange.max > manual.estimatedQuantity);
  assert.ok(manual.explanation.length >= 3);

  // Reference measurement tightens uncertainty and improves confidence
  const anchored = estimateGestureQuantity({
    gesture: "katori_standard",
    ingredient: "besan",
    count: 1,
    utensil: "small_steel_vati",
    fillLevel: "heaped",
    referenceMeasurement: { quantity: 70, unit: "g", label: "Aaji's small steel vati" },
    evidenceQuality: "high"
  });
  assert.equal(anchored.provenance.referenceAnchored, true);
  assert.ok(anchored.uncertaintyRange.spreadPct < manual.uncertaintyRange.spreadPct);
  assert.ok(anchored.confidence > manual.confidence);

  // Unknown ingredient + low evidence quality -> low confidence & wide uncertainty
  const lowQual = estimateGestureQuantity({
    gesture: "chutki",
    ingredient: "mystery heirloom herb blend",
    count: 1,
    evidenceQuality: "low"
  });
  assert.equal(lowQual.lowConfidence, true);
  assert.equal(lowQual.confidenceBand, "low");
  assert.ok(lowQual.uncertaintyRange.spreadPct >= 40);

  // Client landmarks explicitly marked as client_landmark_estimate (still server vision=false)
  const landmarks = estimateGestureQuantity({
    gesture: "mutthi",
    ingredient: "shengdane",
    count: 1,
    landmarkSpanRatio: 1.15
  });
  assert.equal(landmarks.visuallyDetected, true);
  assert.equal(landmarks.visionInferenceOnServer, false);
  assert.equal(landmarks.provenance.provenanceClass, "model_prediction");
});

test("stage recognition: classifies all 7 canonical stages, detects conflicts, handles missing input, supports plugins", () => {
  const cases = [
    { expected: "preparation", input: { transcript: "Rinse thick poha and knead jowar dough on parat", utensil: "parat", heatLevel: "off" } },
    { expected: "heating", input: { transcript: "Preheat oil in kadhai until shimmering", visualCues: ["shimmering_oil"], heatLevel: "medium_high" } },
    { expected: "tempering", input: { transcript: "Add rai, jeera, hing for fodni", visualCues: ["mustard_splutter"], utensil: "tadka_pan", heatLevel: "medium" } },
    { expected: "mixing", input: { transcript: "Whisk besan slurry smooth and stir continuously", visualCues: ["batter_smooth"], utensil: "whisk", heatLevel: "low" } },
    { expected: "simmering", input: { transcript: "Cover and cook on sim pe until thickened", visualCues: ["bubbling_simmer", "steam_wisp"], heatLevel: "sim" } },
    { expected: "roasting", input: { transcript: "Bhunna onions until tel chhodna and golden brown", visualCues: ["oil_separation", "golden_brown"], heatLevel: "medium" } },
    { expected: "finishing", input: { transcript: "Garnish with fresh dhaniya, lemon, and sev before serving", visualCues: ["fluffy_separate"], heatLevel: "off" } }
  ];

  assert.equal(cases.length, CANONICAL_STAGES.length);
  for (const c of cases) {
    const res = recognizeCookingStage(c.input);
    assert.equal(res.predictedStage, c.expected, `Expected ${c.expected}, got ${res.predictedStage}`);
    assert.equal(res.usesNeuralModel, false);
    assert.equal(res.provenanceClass, "model_prediction");
    assert.ok(res.confidence >= 0.65);
  }

  // Missing observations -> unknown + low confidence (never hallucinates)
  const empty = recognizeCookingStage({});
  assert.equal(empty.predictedStage, "unknown");
  assert.equal(empty.lowConfidence, true);
  assert.ok(empty.confidence <= 0.2);

  // Conflicting signals -> lowers confidence & flags conflict
  const conflict = recognizeCookingStage({
    visualCues: ["mustard_splutter"],
    heatLevel: "off",
    transcript: "spluttering mustard"
  });
  assert.ok(conflict.conflicts.length >= 1);
  assert.equal(conflict.lowConfidence, true);

  // Extensible plugin registry supports future local models while keeping deterministic fallback
  const reg = createStageRecognizerRegistry();
  reg.register({
    id: "mock_onnx_v1",
    kind: "local_ml",
    modalities: ["image_observation"],
    usesNeuralModel: true,
    analyze: () => ({ predictedStage: "roasting", confidence: 0.88, modelId: "mock_onnx_v1" })
  });
  assert.equal(reg.list().length, 2);
  assert.equal(reg.get("mock_onnx_v1").analyze({}).predictedStage, "roasting");
  assert.equal(reg.get("nonexistent_model").id, "stage_rules_v1");
});

test("multimodal evidence: detects cross-modality conflicts and summarizes provenance classes", () => {
  const stages = [
    { stageId: "st1", name: "Simmer Pithla", heatLevel: "high" },
    { stageId: "st2", name: "Rest", heatLevel: "off" }
  ];
  const observations = [
    { observationId: "o1", stageId: "st1", modality: "speech_transcript", provenanceClass: "user_entered", evidenceQuality: "medium", payload: { text: "Dropped flame to sim pe" } },
    { observationId: "o2", stageId: "st1", modality: "ingredient_measurement", provenanceClass: "observed_fact", evidenceQuality: "high", payload: { ingredient: "besan", grams: 80 } },
    { observationId: "o3", stageId: "st1", modality: "utensil_gesture", provenanceClass: "model_prediction", evidenceQuality: "low", payload: { ingredient: "besan", estimatedGrams: 180 } }
  ];
  const frames = [
    { frameId: "f1", stageId: "st2", visualCues: ["rapid_boil", "watery_separation", "thickened_glossy"] }
  ];

  const conflicts = detectEvidenceConflicts(observations, stages, frames);
  const types = conflicts.map((c) => c.type);
  assert.ok(types.includes("heat_transcript_mismatch"));
  assert.ok(types.includes("heat_visual_mismatch"));
  assert.ok(types.includes("contradictory_visual_cues"));
  assert.ok(types.includes("measurement_discrepancy"));

  const summary = summarizeProvenance(observations);
  assert.deepEqual(summary.byProvenanceClass, { observed_fact: 1, user_entered: 1, model_prediction: 1 });
});

test("personal cooking twin v2: learns 7 habit dimensions, reports honest confidence, evidence refs, and handles missing/conflicting data", () => {
  const recipe = {
    recipeId: "rcp_pithla",
    ingredients: [
      { name: "Besan", quantity: 100, unit: "g", familyMeasurement: "1 level vati" },
      { name: "Oil", quantity: 20, unit: "ml", andaazUnit: "1 drizzle_circle" }
    ]
  };
  const sig = buildReferencePatternSignature({
    session: { sessionId: "s_ref", title: "Pithla", deviations: [{ ingredient: "chili", direction: "more" }] },
    stages: [
      { stageId: "r1", order: 1, name: "Fodni", instruction: "Splutter rai and hing", actualDurationSec: 180, heatLevel: "low", confirmedCues: ["mustard_splutter"] },
      { stageId: "r2", order: 2, name: "Simmer Pithla", instruction: "Cook covered on sim", actualDurationSec: 480, heatLevel: "sim", confirmedCues: ["kaccha_pan_nikalna", "oil_separation"] }
    ],
    frames: [],
    recipe,
    cookSessions: [
      { deviations: [{ ingredient: "chili", direction: "more" }] },
      { deviations: [{ ingredient: "chili", direction: "more" }] }
    ]
  });

  // Verify all 7 learned habit dimensions exist
  assert.equal(sig.learnedHabits.ingredientProportions.length, 2);
  assert.equal(sig.learnedHabits.cookingDurations.totalSec, 660);
  assert.ok(sig.learnedHabits.heatPreferences.dominantHeatLevel);
  assert.ok(sig.learnedHabits.sensoryCues.includes("oil_separation"));
  assert.deepEqual(sig.learnedHabits.techniquePreferences.canonicalStageSequence, ["tempering", "simmering"]);
  assert.equal(sig.learnedHabits.familyMeasurements.length, 2);
  assert.equal(sig.learnedHabits.commonDeviations[0].count, 2);

  const refPattern = { patternId: "pat_1", cookLabel: "Aaji", ...sig };

  // Missing observations (no stages started yet) -> explicit low confidence & wide margin
  const unstarted = compareSessionToReference({
    session: { sessionId: "s_new" },
    stages: [
      { stageId: "l1", order: 1, name: "Fodni", status: "pending" },
      { stageId: "l2", order: 2, name: "Simmer Pithla", status: "pending" }
    ],
    frames: [],
    observations: [],
    rescues: [],
    referencePattern: refPattern
  });
  assert.equal(unstarted.lowConfidence, true);
  assert.equal(unstarted.confidenceBand, "low");
  assert.equal(unstarted.alignmentRange.marginPts, 20);
  assert.ok(unstarted.confidenceReasons.length >= 1);

  // Conflicting evidence lowers confidence & surfaces evidenceReferences + actionableNextSteps
  const withConflict = compareSessionToReference({
    session: { sessionId: "s_conf" },
    stages: [
      { stageId: "l1", order: 1, name: "Fodni", status: "completed", actualDurationSec: 180, heatLevel: "low", confirmedCues: ["mustard_splutter"] },
      { stageId: "l2", order: 2, name: "Simmer Pithla", status: "completed", actualDurationSec: 470, heatLevel: "high", confirmedCues: ["kaccha_pan_nikalna", "oil_separation"] }
    ],
    frames: [{ frameId: "frm_1", stageId: "l2", mediaId: "med_1", visualCues: ["oil_separation"], cueEvaluation: { warnings: [] } }],
    observations: [{ observationId: "obs_1", stageId: "l2", modality: "speech_transcript", provenanceClass: "user_entered", payload: { text: "Keeping gas on sim" } }],
    rescues: [],
    referencePattern: refPattern
  });
  assert.equal(withConflict.overallAlignmentScore % 5, 0); // avoids false precision
  assert.ok(withConflict.conflictsDetected.length >= 1);
  assert.ok(withConflict.evidenceReferences.some((e) => e.id === "frm_1" && e.provenanceClass === "observed_fact"));
  assert.ok(withConflict.evidenceReferences.some((e) => e.id === "obs_1" && e.provenanceClass === "user_entered"));
  assert.ok(withConflict.actionableNextSteps[0].includes("Verify conflicting signals"));
});

test("recipe rescue v2: supports all 7 core disaster categories with whyItHelps & limitations", () => {
  const requiredProblems = [
    { problem: "too_salty", dishType: "curry" },
    { problem: "too_spicy", dishType: "dal" },
    { problem: "too_thick", dishType: "curry" },
    { problem: "too_watery", dishType: "dal" },
    { problem: "burnt", dishType: "dal" },
    { problem: "undercooked", dishType: "dry_sabzi" },
    { problem: "overcooked", dishType: "snack" }
  ];

  for (const tc of requiredProblems) {
    const res = diagnoseCookingProblem(tc);
    assert.ok(res.recommendedFixes.length >= 1, `Expected fixes for ${tc.problem}`);
    for (const fix of res.recommendedFixes) {
      assert.ok(typeof fix.whyItHelps === "string" && fix.whyItHelps.length > 15, `Missing whyItHelps on ${fix.id}`);
      assert.ok(typeof fix.limitations === "string" && fix.limitations.length > 10, `Missing limitations on ${fix.id}`);
    }
  }
});

test("API integration: multimodal observations provenance guard, stage recognition endpoint, and timeline fusion", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-intel-api-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "intelligence-api-test-secret-32-chars-minimum!"
  });
  const app = createApp({ config });

  const invoke = async ({ method = "GET", path: reqPath = "/", token = null, body = null }) => {
    const res = await app.handler({
      version: "2.0",
      rawPath: reqPath,
      headers: { host: "localhost:3000", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      requestContext: { http: { method, path: reqPath, sourceIp: "127.0.0.1" } },
      body: body ? JSON.stringify(body) : null
    });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };

  try {
    // Public stage models & recognize-stage endpoints
    const models = await invoke({ path: "/intelligence/stage-models" });
    assert.equal(models.status, 200);
    assert.equal(models.body.data.canonicalStages.length, 7);

    const recognized = await invoke({
      method: "POST",
      path: "/intelligence/recognize-stage",
      body: { transcript: "Mustard seeds spluttering in tadka pan for fodni", visualCues: ["mustard_splutter"], heatLevel: "medium" }
    });
    assert.equal(recognized.status, 200);
    assert.equal(recognized.body.data.predictedStage, "tempering");

    // Register user & start session
    const reg = await invoke({
      method: "POST",
      path: "/auth/register",
      body: { email: "intel@andaazse.in", password: "Password123!", name: "IntelCook" }
    });
    const token = reg.body.data.tokens.accessToken;
    const ses = await invoke({
      method: "POST",
      path: "/sessions",
      token,
      body: { title: "Pithla", dishType: "curry" }
    });
    const sid = ses.body.data.sessionId;
    const st1 = ses.body.data.stages[0].stageId;

    // Guard: manual_entry cannot masquerade as observed_fact
    const fakeFact = await invoke({
      method: "POST",
      path: `/sessions/${sid}/observations`,
      token,
      body: { modality: "utensil_gesture", provenanceClass: "observed_fact", source: "manual_entry", payload: { gesture: "mutthi" } }
    });
    assert.equal(fakeFact.status, 400);

    // Guard: model_prediction requires modelId
    const missingModel = await invoke({
      method: "POST",
      path: `/sessions/${sid}/observations`,
      token,
      body: { modality: "video_frame", provenanceClass: "model_prediction", payload: { visualCues: ["oil_separation"] } }
    });
    assert.equal(missingModel.status, 400);

    // Valid multimodal speech observation recorded & fused into Evidence Timeline
    const obsRes = await invoke({
      method: "POST",
      path: `/sessions/${sid}/observations`,
      token,
      body: {
        modality: "speech_transcript",
        provenanceClass: "user_entered",
        source: "voice_note_manual",
        stageId: st1,
        timestampSec: 45,
        evidenceQuality: "high",
        payload: { text: "Turned gas to high flame for tempering" }
      }
    });
    assert.equal(obsRes.status, 201);

    const obsList = await invoke({ path: `/sessions/${sid}/observations`, token });
    assert.equal(obsList.status, 200);
    assert.equal(obsList.body.data.count, 1);
    assert.ok(obsList.body.data.conflicts.some((c) => c.type === "heat_transcript_mismatch"));

    const timeline = await invoke({ path: `/sessions/${sid}/timeline`, token });
    assert.equal(timeline.status, 200);
    assert.equal(timeline.body.data.stats.totalObservations, 1);
    assert.ok(timeline.body.data.events.some((e) => e.type === "observation:speech_transcript"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Mission 18 Personal Cooking Twin MVP: matching techniques, sequence order, evidence-only proportions, missing timestamps, and transparent calculation", () => {
  const refRecipe = {
    recipeId: "rcp_aaji_pithla",
    ingredients: [
      { name: "Besan", quantity: 100, unit: "g", familyMeasurement: "1 level steel vati" },
      { name: "Oil", quantity: 20, unit: "ml", andaazUnit: "1 drizzle_circle" }
    ],
    sourceVideo: { mediaId: "med_ref", fileName: "aaji_pithla.mp4", modelId: "qwen3.5:2b", confirmedCount: 4 }
  };

  const refSig = buildReferencePatternSignature({
    session: { sessionId: "ses_aaji", title: "Aaji's Zanzanit Pithla" },
    stages: [
      { stageId: "r1", order: 1, name: "Fodni / Tempering", instruction: "Splutter rai and hing", actualDurationSec: 180, heatLevel: "low", confirmedCues: ["mustard_splutter"] },
      { stageId: "r2", order: 2, name: "Besan Simmer", instruction: "Simmer covered on low flame", actualDurationSec: 420, heatLevel: "sim", confirmedCues: ["oil_separation", "kaccha_pan_nikalna"] }
    ],
    frames: [],
    recipe: refRecipe
  });
  assert.equal(refSig.recipeProvenance?.mediaId, "med_ref");

  const refPattern = { patternId: "pat_aaji", cookLabel: "Sunita Aaji", title: "Aaji's Gold-Standard Pithla", ...refSig };

  // 1. Evidence-backed comparison with matching heat on stage 1, out-of-order timestamps, logged deviation, and recipe proportion diff
  const learnerRecipe = {
    recipeId: "rcp_meera_pithla",
    ingredients: [
      { name: "Besan", quantity: 100, unit: "g" },
      { name: "Oil", quantity: 40, unit: "ml" } // 0.40 ratio vs Aaji's 0.20 ratio!
    ]
  };
  const compared = compareSessionToReference({
    session: {
      sessionId: "ses_meera",
      title: "Meera's First Pithla",
      status: "completed",
      deviations: [{ ingredient: "green chili", direction: "more", note: "extra spicy" }]
    },
    stages: [
      { stageId: "m1", order: 1, name: "Fodni / Tempering", status: "completed", actualDurationSec: 175, startedAt: "2026-12-19T10:10:00Z", heatLevel: "low", confirmedCues: ["mustard_splutter"] },
      { stageId: "m2", order: 2, name: "Besan Simmer", status: "completed", actualDurationSec: 210, startedAt: "2026-12-19T10:02:00Z", heatLevel: "high", confirmedCues: ["kaccha_pan_nikalna"] }
    ],
    frames: [{ frameId: "frm_m1", stageId: "m1", mediaId: "med_m1", visualCues: ["mustard_splutter"], cueEvaluation: { warnings: [] } }],
    observations: [],
    rescues: [],
    referencePattern: refPattern,
    learnerRecipe,
    learnerUser: { name: "Meera" }
  });

  assert.equal(compared.deterministicEngine, true);
  assert.equal(compared.aiModelUsed, false);
  assert.equal(compared.provenanceClass, "deterministic_rule");
  assert.equal(compared.referenceCookProfile.cookLabel, "Sunita Aaji");
  assert.equal(compared.currentCookProfile.cookLabel, "Meera");
  assert.match(compared.scoreBreakdown.formula, /× 0\.40.*rounded to/);

  // Matching techniques backed by stage 1
  assert.ok(compared.matchingTechniques.some((t) => t.dimension === "heat_control" && t.stageOrder === 1));
  assert.ok(compared.matchingTechniques.some((t) => t.dimension === "timing_pace" && t.stageOrder === 1));
  assert.ok(compared.matchingTechniques.some((t) => t.dimension === "sensory_cues" && t.stageOrder === 1));

  // Out-of-order stage timestamp detected honestly
  assert.equal(compared.sequenceComparison.sequenceAligned, false);
  assert.ok(compared.sequenceComparison.outOfOrderStages.length >= 1);

  // Evidence-backed proportion comparison shows Oil ratio diff + green chili deviation
  assert.equal(compared.proportionComparison.evidenceAvailable, true);
  assert.ok(compared.proportionComparison.differences.some((d) => d.ingredient === "Oil" && d.source === "recipe_quantities"));
  assert.ok(compared.proportionComparison.differences.some((d) => d.ingredient === "green chili" && d.source === "session_deviation"));

  // Personalised guidance explains its concrete evidence
  assert.ok(compared.nextGuidance.length >= 1);
  assert.ok(compared.nextGuidance[0].evidenceExplanation.length > 10);

  // 2. Missing timing & missing quantities -> NEVER invent proportions or timing matches
  const missingData = compareSessionToReference({
    session: { sessionId: "ses_sparse", title: "Sparse Cook", status: "active" },
    stages: [
      { stageId: "sp1", order: 1, name: "Fodni / Tempering", status: "completed", heatLevel: "low", confirmedCues: [] } // no actualDurationSec, no startedAt
    ],
    frames: [],
    observations: [],
    rescues: [],
    referencePattern: refPattern,
    learnerRecipe: { ingredients: [{ name: "Besan", quantity: null }] } // unquantified!
  });
  assert.equal(missingData.scoreBreakdown.timingEvidenceAvailable, false);
  assert.equal(missingData.stageComparisons[0].timingAvailable, false);
  assert.equal(missingData.proportionComparison.evidenceAvailable, false);
  assert.equal(missingData.proportionComparison.differences.length, 0);
  assert.ok(missingData.missingEvidence.length >= 2);
  assert.equal(missingData.sequenceComparison.skippedStages.length, 1);
});
