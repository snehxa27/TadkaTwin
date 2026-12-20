import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createApp } from "../src/app.mjs";
import { loadConfig } from "../src/config.mjs";
import { createStore } from "../src/db/index.mjs";
import {
  DEFAULT_OLLAMA_NUM_PREDICT,
  VISION_JSON_SCHEMA,
  VISION_PROMPT_PROFILE,
  VISION_PROMPT_VERSION,
  buildCookingFramePrompt,
  createNemotronOmniProvider,
  createOllamaVlmProvider,
  createVisionProviderRegistry,
  enforceCertaintyConsistency,
  extractJsonObject,
  normalizeVisionOutput,
  validateVisualEvidence
} from "../src/ai/visionProviders.mjs";
import { alignTranscriptToFrames, detectSpeechEngine, parseWhisperTimestamps } from "../src/ai/speechProvider.mjs";
import {
  buildDeterministicStageSupport,
  canonicalEntityKey,
  createVideoAnalysisModule,
  scanVideoTimeline,
  selectSampleFrames,
  shouldUseTemporalPair,
  summarizeObservations
} from "../src/modules/videoAnalysis.mjs";
import { evaluatePredictionsAgainstGroundTruth } from "../scripts/eval-vision-dataset.mjs";
import { buildLongestEdgeFfmpegFilter, computeLongestEdgeDimensions } from "../src/processing/videoProcessor.mjs";
import { buildRecipeDraftFromAnalysis } from "../src/intelligence/recipeDraft.mjs";

const TINY_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9
]);

test("visionProviders: strict JSON parsing, hand-utensil filtering, ambiguity capping, action honesty & speech alignment", async () => {
  const parsed = extractJsonObject(`\`\`\`json\n{"ingredients":[{"name":"Tomato","visibility":"clear","confidence":1.5,"visualEvidence":"red"},{"name":"spice paste","visibility":"ambiguous","confidence":0.95,"visualEvidence":"blurry"}],"utensils":[{"name":"human hand","confidence":1},{"name":"Metal Pot","confidence":0.9,"visualEvidence":"steel"}],"actions":[{"name":"pouring","evidenceType":"temporal_motion","confidence":0.8,"visualEvidence":"liquid stream"},{"name":"chopping","evidenceType":"static_uncertain","confidence":0.9,"visualEvidence":"knife sitting still"}],"stage":{"name":"ingredient_addition","confidence":0.88,"reason":"adding"},"sceneSummary":"Tomato in pot"}\n\`\`\``);
  const norm = normalizeVisionOutput(parsed, { provider: "ollama_vlm", modelId: "qwen3.5:2b", modelVersion: "qwen3.5:2b (Q8_0)", latencyMs: 120, temporalContextUsed: true });

  assert.equal(norm.ingredients[0].name, "tomato");
  assert.equal(norm.ingredients[0].confidence, 0.82); // Capped non-calibrated ceiling for small VLMs
  assert.equal(norm.ingredients[0].visibilityState, "clearly_visible");
  assert.equal(norm.ingredients[0].confidenceCalibrated, false);
  assert.equal(norm.ingredients[0].isAmbiguous, false);
  // Uncertain/ambiguous ingredient confidence is honestly capped at 0.42
  assert.equal(norm.ingredients[1].visibility, "ambiguous");
  assert.equal(norm.ingredients[1].visibilityState, "uncertain");
  assert.equal(norm.ingredients[1].confidence, 0.42);
  assert.equal(norm.ingredients[1].isAmbiguous, true);
  assert.deepEqual(norm.utensils.map((u) => u.name), ["metal pot"]); // human hand stripped!
  // Static-uncertain chopping action is honestly filtered out, keeping only verified pouring
  assert.deepEqual(norm.actions.map((a) => a.name), ["pouring"]);
  assert.equal(norm.actions[0].temporalContextUsed, true);
  assert.equal(norm.stage.name, "ingredient_addition");
  assert.equal(norm.provenanceClass, "model_prediction");

  // Nearby-frame canonical entity dedupe & deterministic stage sequence separation
  assert.equal(canonicalEntityKey("Tomatoes"), canonicalEntityKey("tomato"));
  assert.equal(canonicalEntityKey("Dried Red Chilies"), canonicalEntityKey("dried red chili"));
  const detStage = buildDeterministicStageSupport([
    { frameId: "f1", timestampSec: 0, timestampFormatted: "00:00.0", stage: { name: "serving", confidence: 0.9 } },
    { frameId: "f2", timestampSec: 15, timestampFormatted: "00:15.0", stage: { name: "ingredient_addition", confidence: 0.9 } },
    { frameId: "f3", timestampSec: 35, timestampFormatted: "00:35.0", stage: { name: "cooking", confidence: 0.85 } }
  ]);
  assert.equal(detStage.provenanceClass, "deterministic_rule");
  assert.equal(detStage.hasOpeningHookPreview, true);
  assert.equal(detStage.stageProgression.length, 3);

  assert.throws(() => normalizeVisionOutput(null, { provider: "ollama_vlm", modelId: "qwen3.5:2b", latencyMs: 5 }), (e) => e.code === "AI_PARSE_FAILED");

  // Nemotron provider honestly reports unavailable when NEMOTRON_API_URL is unset
  const nemo = createNemotronOmniProvider({ apiUrl: "" });
  const nemoStatus = await nemo.checkAvailability();
  assert.equal(nemoStatus.available, false);
  assert.match(nemoStatus.reason, /Nemotron 3 Nano Omni/i);

  // Ollama provider reports unavailable cleanly when unreachable
  const badOllama = createOllamaVlmProvider({
    baseUrl: "http://127.0.0.1:19999",
    fetchImpl: async () => { throw new Error("ECONNREFUSED"); }
  });
  const olStatus = await badOllama.checkAvailability();
  assert.equal(olStatus.available, false);

  // Speech timestamp parsing & frame alignment
  const segs = parseWhisperTimestamps("[00:00:02.100 --> 00:00:05.500] Lal mirch aur tamatar daale\n[00:00:14.200 --> 00:00:18.000] Thoda namak");
  assert.equal(segs.length, 2);
  const aligned = alignTranscriptToFrames(segs, [
    { frameId: "vfr_1", timestampSec: 0 },
    { frameId: "vfr_4", timestampSec: 15 }
  ]);
  assert.equal(aligned[0].alignedFrameId, "vfr_1");
  assert.equal(aligned[1].alignedFrameId, "vfr_4");
  assert.equal(detectSpeechEngine().engine, "whisper.cpp");
});

test("videoAnalysis lifecycle: frame sampling, inference persistence, confirm/correct/reject, idempotency & failure handling", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-va-mod-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "video-analysis-test-secret-at-least-32-chars!!"
  });
  const store = createStore(config);

  // Evenly sampled frames check
  const sample3 = selectSampleFrames([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ frameId: `f${i}` })), 3);
  assert.deepEqual(sample3.map((f) => f.frameId), ["f0", "f5", "f10"]);

  let inferenceCalls = 0;
  let shouldFail = false;
  const fakeProvider = {
    id: "ollama_vlm",
    name: "Test VLM",
    modelId: "qwen3.5:2b-test",
    costTier: "free_local",
    async checkAvailability() {
      return shouldFail ? { available: false, reason: "Simulated Ollama offline" } : { available: true, modelId: "qwen3.5:2b-test" };
    },
    async analyzeFrame({ timestampSec }) {
      inferenceCalls += 1;
      if (shouldFail) {
        const e = new Error("Simulated provider offline");
        e.code = "AI_PROVIDER_UNAVAILABLE";
        throw e;
      }
      return {
        provider: "ollama_vlm",
        modelId: "qwen3.5:2b-test",
        latencyMs: 85,
        provenanceClass: "model_prediction",
        ingredients: [{ name: timestampSec === 0 ? "dumplings" : "tomato", approxQuantity: "2 whole", confidence: 0.94, visualEvidence: "visible red tomato" }],
        utensils: [{ name: "metal pot", confidence: 0.91, visualEvidence: "steel vessel" }],
        actions: [{ name: "boiling", confidence: 0.82, visualEvidence: "steam rising" }],
        stage: { name: timestampSec === 0 ? "serving" : "cooking", confidence: 0.88, reason: "visual stage" },
        sceneSummary: `Frame at ${timestampSec}s shows cooking.`
      };
    }
  };

  const registry = createVisionProviderRegistry({ customProviders: { ollama_vlm: fakeProvider } });
  const va = createVideoAnalysisModule({ store, config, providerRegistry: registry });

  try {
    const user = { userId: "usr_cook1" };
    const otherUser = { userId: "usr_other" };

    // Seed session, media, and 2 extracted frames on disk
    await store.putItem({ pk: "SESSION#ses_ai1", sk: "META", entityType: "SESSION", sessionId: "ses_ai1", userId: user.userId, title: "Momo Chutney" });
    await store.putItem({
      pk: "MEDIA#med_ai1", sk: "META", entityType: "MEDIA",
      mediaId: "med_ai1", userId: user.userId, kind: "video", purpose: "cooking_video",
      mimeType: "video/mp4", sizeBytes: 1000, fileName: "momo.mp4",
      s3Bucket: "andaazse7319", s3Key: "users/usr_cook1/videos/med_ai1.mp4",
      sessionId: "ses_ai1", status: "uploaded", createdAt: new Date().toISOString()
    });

    for (const [idx, ts] of [[1, 0], [2, 15]]) {
      const k = `users/usr_cook1/frames/med_ai1/thumb_00${idx}_${ts * 1000}.jpg`;
      const full = path.join(tmpDir, k);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, TINY_JPEG);
      await store.putItem({
        pk: "MEDIA#med_ai1",
        sk: `EXTRACTED_FRAME#${String(ts * 100).padStart(9, "0")}#vfr_${idx}`,
        entityType: "EXTRACTED_FRAME",
        frameId: `vfr_${idx}`,
        videoId: "med_ai1",
        mediaId: "med_ai1",
        userId: user.userId,
        timestampSec: ts,
        timestampMs: ts * 1000,
        timestampFormatted: ts === 0 ? "00:00.0" : "00:15.0",
        thumbnailLocation: { storageProvider: "local", bucket: "andaazse7319", key: k },
        imageLocation: { storageProvider: "local", bucket: "andaazse7319", key: k },
        thumbS3Key: k,
        s3Key: k
      });
    }

    // 1. Queue-only -> worker drains AI_ANALYSIS_QUEUE
    const queued = await va.enqueueAnalysis("med_ai1", user, { maxFramesToAnalyze: 6, mode: "queue_only" });
    assert.equal(queued.status, "queued");
    const drained = await va.processQueuedAnalysisJobs({ limit: 5 });
    assert.equal(drained.length, 1);
    assert.equal(drained[0].status, "completed");
    assert.equal(drained[0].framesAnalyzed, 2);
    assert.equal(inferenceCalls, 2);

    // 2. Verify structured observations, signed frame URLs & Evidence Timeline model_prediction linkage
    const analysis = await va.getMediaAnalysis("med_ai1", user, "http://127.0.0.1:3000");
    assert.equal(analysis.status, "completed");
    assert.equal(analysis.provenanceClass, "model_prediction");
    assert.equal(analysis.deterministicSupport.provenanceClass, "deterministic_rule");
    assert.equal(analysis.summary.ingredients.length, 2);
    assert.equal(analysis.summary.utensils[0].label, "metal pot");
    assert.ok(analysis.observations[0].detectionId.startsWith("aobs_"));
    assert.ok(analysis.observations[0].evidenceReference.frameId);
    assert.ok(analysis.observations[0].thumbnailUrl.includes("/media/local-asset?token="));

    const timelineObs = await store.queryByPk("SESSION#ses_ai1", { skPrefix: "OBS#", limit: 20 });
    assert.equal(timelineObs.length, 2);
    assert.equal(timelineObs[0].provenanceClass, "model_prediction");
    assert.equal(timelineObs[0].modelId, "qwen3.5:2b-test");

    // 3. Human-in-the-loop Confirm, Correct & Reject
    const ingObs = analysis.observations.find((o) => o.category === "ingredient" && o.label === "tomato");
    const utObs = analysis.observations.find((o) => o.category === "utensil");
    const actObs = analysis.observations.find((o) => o.category === "action");

    await va.verifyObservation("med_ai1", utObs.observationId, user, { verificationStatus: "confirmed" });
    await va.verifyObservation("med_ai1", ingObs.observationId, user, {
      verificationStatus: "corrected",
      correctedLabel: "kashmiri tomato",
      correctionNote: "Desi red tomatoes"
    });
    await va.verifyObservation("med_ai1", actObs.observationId, user, { verificationStatus: "rejected" });

    // Cross-user isolation check
    await assert.rejects(() => va.verifyObservation("med_ai1", utObs.observationId, otherUser, { verificationStatus: "confirmed" }), /Not authorized/);

    const afterVerify = await va.getMediaAnalysis("med_ai1", user, "http://127.0.0.1:3000");
    assert.ok(afterVerify.summary.ingredients.some((i) => i.label === "kashmiri tomato"));
    assert.equal(afterVerify.summary.verificationCounts.confirmed, 1);
    assert.equal(afterVerify.summary.verificationCounts.corrected, 1);
    assert.equal(afterVerify.summary.verificationCounts.rejected, 1);

    // 4. Repeat analysis without force reuses existing completed job (zero duplicate inference)
    const repeat = await va.enqueueAnalysis("med_ai1", user, { maxFramesToAnalyze: 6 });
    assert.equal(repeat.reusedExisting, true);
    assert.equal(inferenceCalls, 2);

    // 5. Graceful provider failure (force=true when provider offline)
    shouldFail = true;
    const failed = await va.enqueueAnalysis("med_ai1", user, { maxFramesToAnalyze: 6, force: true, mode: "sync" });
    assert.equal(failed.status, "failed");
    assert.equal(failed.errorCode, "AI_PROVIDER_UNAVAILABLE");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("videoAnalysis HTTP API routes: /ai/providers, /media/:id/analyze, /media/:id/analysis, /ai-jobs", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-va-api-"));
  const app = createApp({
    config: loadConfig({
      NODE_ENV: "test",
      STORAGE_BACKEND: "local",
      LOCAL_DATA_FILE: "memory",
      LOCAL_STORAGE_DIR: tmpDir,
      JWT_SECRET: "video-analysis-api-test-secret-32-chars!!"
    })
  });

  const call = async (method, rawPath, { token, body } = {}) => {
    const res = await app.handler({
      version: "2.0",
      rawPath,
      headers: {
        host: "127.0.0.1:3000",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {})
      },
      requestContext: { http: { method, path: rawPath, sourceIp: "127.0.0.1" } },
      body: body ? JSON.stringify(body) : null
    });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };

  try {
    const prov = await call("GET", "/ai/providers");
    assert.equal(prov.status, 200);
    assert.ok(prov.json.data.vision.nemotron_omni);
    assert.ok(prov.json.data.vision.ollama_vlm);
    assert.equal(prov.json.data.speech.engine, "whisper.cpp");

    assert.equal((await call("GET", "/ai-jobs")).status, 401);

    const reg = await call("POST", "/auth/register", { body: { name: "AI Cook", email: "aicook@pune.in", password: "Password123!" } });
    const token = reg.json.data.tokens.accessToken;

    const prep = await call("POST", "/media/prepare-video", {
      token,
      body: { mimeType: "video/mp4", sizeBytes: 200, fileName: "test.mp4", purpose: "cooking_video" }
    });
    const mediaId = prep.json.data.media.mediaId;
    await call("POST", `/media/${mediaId}/confirm`, { token, body: {} });

    const queued = await call("POST", `/media/${mediaId}/analyze`, { token, body: { maxFramesToAnalyze: 3, mode: "queue_only" } });
    assert.equal(queued.status, 202);
    assert.equal(queued.json.data.status, "queued");

    const analysis = await call("GET", `/media/${mediaId}/analysis`, { token });
    assert.equal(analysis.status, 200);
    assert.equal(analysis.json.data.status, "queued");

    const jobs = await call("GET", "/ai-jobs", { token });
    assert.equal(jobs.status, 200);
    assert.equal(jobs.json.data.items.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("visionProviders truncation & strict schema validation: raises token cap and reports incomplete JSON honestly", async () => {
  assert.ok(DEFAULT_OLLAMA_NUM_PREDICT >= 512 && DEFAULT_OLLAMA_NUM_PREDICT <= 640);

  let capturedOptions = null;
  // 1. Truncated response (done_reason: "length") throws AI_OUTPUT_TRUNCATED
  const truncatedProvider = createOllamaVlmProvider({
    fetchImpl: async (_url, init) => {
      capturedOptions = JSON.parse(init.body).options;
      return {
        ok: true,
        async json() {
          return {
            done_reason: "length",
            eval_count: capturedOptions.num_predict,
            message: { content: "{\"ingredients\":[{\"name\":\"red chili\",\"visualEvid" }
          };
        }
      };
    }
  });
  await assert.rejects(
    () => truncatedProvider.analyzeFrame({ imageBuffer: TINY_JPEG, timestampFormatted: "00:10.0" }),
    (err) => err.code === "AI_OUTPUT_TRUNCATED" && /token limit/i.test(err.message)
  );
  assert.equal(capturedOptions.num_predict, DEFAULT_OLLAMA_NUM_PREDICT);
  assert.ok(capturedOptions.num_ctx >= 2048);

  // 2. Valid JSON missing required schema keys throws AI_INCOMPLETE_OUTPUT (never fabricates empty detections)
  assert.throws(
    () => normalizeVisionOutput({ ingredients: [] }, { provider: "ollama_vlm", modelId: "qwen3.5:2b", latencyMs: 50 }),
    (err) => err.code === "AI_INCOMPLETE_OUTPUT"
  );

  // 3. Complete response propagates evalCount and finishReason cleanly
  const okProvider = createOllamaVlmProvider({
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          done_reason: "stop",
          eval_count: 215,
          message: {
            content: JSON.stringify({
              ingredients: [{ name: "tomato", visibility: "clear", approxQuantity: "2 whole", confidence: 0.9, visualEvidence: "red tomatoes in pot" }],
              utensils: [{ name: "metal pot", confidence: 0.92, visualEvidence: "stainless pot on stove" }],
              actions: [{ name: "boiling", evidenceType: "visible_process", confidence: 0.85, visualEvidence: "bubbling water" }],
              stage: { name: "cooking", confidence: 0.88, reason: "boiling tomatoes" },
              sceneSummary: "Tomatoes boiling in metal pot."
            })
          }
        };
      }
    })
  });
  const out = await okProvider.analyzeFrame({ imageBuffer: TINY_JPEG, timestampFormatted: "00:15.0" });
  assert.equal(out.evalCount, 215);
  assert.equal(out.finishReason, "stop");
  assert.equal(out.ingredients[0].name, "tomato");
});

test("recipeDraft: uses ONLY confirmed/corrected observations, excludes rejected & unverified, never invents quantities, and flags missing info", () => {
  // 1. Insufficient evidence (only unverified & rejected observations) -> readyToSave: false + blocking prompt
  const unverifiedOnly = buildRecipeDraftFromAnalysis({
    mediaId: "med_empty",
    fileName: "momo_chutney.mp4",
    modelId: "qwen3.5:2b",
    observations: [
      { observationId: "o1", frameId: "vfr_1", timestampSec: 0, timestampFormatted: "00:00.0", category: "ingredient", label: "tomatoes", confidence: 0.95, verificationStatus: "unverified" },
      { observationId: "o2", frameId: "vfr_2", timestampSec: 10, timestampFormatted: "00:10.0", category: "ingredient", label: "pot", confidence: 0.75, verificationStatus: "rejected" }
    ]
  });
  assert.equal(unverifiedOnly.readyToSave, false);
  assert.equal(unverifiedOnly.ingredients.length, 0);
  assert.equal(unverifiedOnly.provenanceBreakdown.humanVerification.unverifiedExcludedCount, 1);
  assert.equal(unverifiedOnly.provenanceBreakdown.humanVerification.rejectedExcludedCount, 1);
  assert.ok(unverifiedOnly.missingInformation.some((m) => m.severity === "blocking"));

  // 2. Mixed verified, corrected, rejected, and unverified observations
  const draft = buildRecipeDraftFromAnalysis({
    mediaId: "med_momo",
    fileName: "vidssave.com_Street_Style_Momos_Chutney_Recipe_480P.mp4",
    provider: "ollama_vlm",
    modelId: "qwen3.5:2b",
    modelVersion: "qwen3.5:2b (Ollama Q8_0 + CLIP-331M)",
    observations: [
      { observationId: "o_ing1", frameId: "vfr_1", timestampSec: 20, timestampFormatted: "00:20.0", category: "ingredient", label: "tomatoes", confidence: 0.98, visualEvidence: "red round fruits in pot", verificationStatus: "confirmed" },
      { observationId: "o_ing2", frameId: "vfr_2", timestampSec: 50, timestampFormatted: "00:50.0", category: "ingredient", label: "shrimp", correctedLabel: "steamed momos", approxQuantity: "6 pieces", confidence: 0.98, visualEvidence: "pleated dumplings", verificationStatus: "corrected" },
      { observationId: "o_rej", frameId: "vfr_3", timestampSec: 10, timestampFormatted: "00:10.0", category: "ingredient", label: "pot", confidence: 0.75, verificationStatus: "rejected" },
      { observationId: "o_unv", frameId: "vfr_4", timestampSec: 30, timestampFormatted: "00:30.0", category: "ingredient", label: "garlic powder", confidence: 0.65, verificationStatus: "unverified" },
      { observationId: "o_ut1", frameId: "vfr_5", timestampSec: 10, timestampFormatted: "00:10.0", category: "utensil", label: "pan", confidence: 0.99, verificationStatus: "confirmed" },
      { observationId: "o_ut_rej", frameId: "vfr_6", timestampSec: 50, timestampFormatted: "00:50.0", category: "utensil", label: "chopsticks", confidence: 0.99, verificationStatus: "rejected" },
      { observationId: "o_act1", frameId: "vfr_5", timestampSec: 10, timestampFormatted: "00:10.0", category: "action", label: "stirring", confidence: 0.99, verificationStatus: "confirmed" },
      { observationId: "o_stg1", frameId: "vfr_1", timestampSec: 0, timestampFormatted: "00:00.0", category: "stage", label: "preparation", confidence: 0.95, verificationStatus: "confirmed" },
      { observationId: "o_stg2", frameId: "vfr_5", timestampSec: 10, timestampFormatted: "00:10.0", category: "stage", label: "cooking", confidence: 0.99, verificationStatus: "confirmed" }
    ]
  });

  assert.equal(draft.readyToSave, true);
  assert.equal(draft.dishType, "chutney");
  assert.match(draft.title, /Momos Chutney/i);

  // Only confirmed & corrected ingredients included; rejected ("pot") and unverified ("garlic powder") strictly excluded!
  const ingNames = draft.ingredients.map((i) => i.name.toLowerCase());
  assert.deepEqual(ingNames, ["tomatoes", "steamed momos"]);
  assert.ok(!ingNames.includes("pot"));
  assert.ok(!ingNames.includes("garlic powder"));

  // Never invent exact metric quantities
  for (const ing of draft.ingredients) {
    assert.equal(ing.quantity, null);
    assert.equal(ing.unit, null);
    assert.equal(ing.provenance, "user_confirmed");
    assert.ok(ing.evidenceRefs.length >= 1);
  }
  const momos = draft.ingredients.find((i) => i.name.toLowerCase() === "steamed momos");
  assert.equal(momos.quantityConfidence, "low");
  assert.equal(momos.quantitySource, "visually_observed");
  assert.equal(momos.originalPrediction, "shrimp");
  const tomatoes = draft.ingredients.find((i) => i.name.toLowerCase() === "tomatoes");
  assert.equal(tomatoes.quantityConfidence, "none");
  assert.equal(tomatoes.quantitySource, "estimated");

  // Utensils exclude rejected chopsticks
  assert.deepEqual(draft.utensils.map((u) => u.name.toLowerCase()), ["pan"]);

  // Stages & deterministic provenance clearly marked
  assert.equal(draft.stages.length, 2);
  assert.equal(draft.preparationSteps.length, 1);
  assert.equal(draft.provenanceBreakdown.deterministicAssembler.ruleId, "recipe_draft_assembler_v1");
  assert.equal(draft.provenanceBreakdown.humanVerification.confirmedCount, 5);
  assert.equal(draft.provenanceBreakdown.humanVerification.correctedCount, 1);
  assert.equal(draft.provenanceBreakdown.humanVerification.rejectedExcludedCount, 2);
  assert.equal(draft.provenanceBreakdown.humanVerification.unverifiedExcludedCount, 1);
});

test("POST /media/:mediaId/recipe-draft -> POST /recipes end-to-end persistence with evidence provenance", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-draft-http-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "video-recipe-draft-http-secret-at-least-32-chars!!"
  });
  const app = createApp({ config });

  const call = async (method, rawPath, { token, body } = {}) => {
    const [pathOnly, rawQueryString = ""] = rawPath.split("?");
    const res = await app.handler({
      version: "2.0",
      rawPath: pathOnly,
      rawQueryString,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {})
      },
      requestContext: { http: { method, path: pathOnly, sourceIp: "127.0.0.1" } },
      body: body ? JSON.stringify(body) : null
    });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };

  try {
    const reg = await call("POST", "/auth/register", { body: { name: "Draft Cook", email: "draftcook@pune.in", password: "Password123!" } });
    const token = reg.json.data.tokens.accessToken;
    const userId = reg.json.data.user.userId;
    const otherReg = await call("POST", "/auth/register", { body: { name: "Other Cook", email: "othercook@pune.in", password: "Password123!" } });
    const otherToken = otherReg.json.data.tokens.accessToken;

    const prep = await call("POST", "/media/prepare-video", {
      token,
      body: { mimeType: "video/mp4", sizeBytes: 512, fileName: "momo_chutney.mp4", purpose: "cooking_video" }
    });
    const mediaId = prep.json.data.media.mediaId;
    await call("POST", `/media/${mediaId}/confirm`, { token, body: {} });

    // Seed verified + rejected observations directly into store (as produced by vision worker)
    await app.store.putItem({
      pk: `MEDIA#${mediaId}`, sk: "AI_OBS#000002000#aobs_1", entityType: "AI_OBSERVATION",
      observationId: "aobs_1", detectionId: "aobs_1", videoId: mediaId, frameId: "vfr_20", userId,
      timestampSec: 20, timestampFormatted: "00:20.0", category: "ingredient", label: "tomatoes", prediction: "tomatoes",
      confidence: 0.98, visualEvidence: "red tomatoes in pot", modelId: "qwen3.5:2b", verificationStatus: "confirmed"
    });
    await app.store.putItem({
      pk: `MEDIA#${mediaId}`, sk: "AI_OBS#000001000#aobs_2", entityType: "AI_OBSERVATION",
      observationId: "aobs_2", detectionId: "aobs_2", videoId: mediaId, frameId: "vfr_10", userId,
      timestampSec: 10, timestampFormatted: "00:10.0", category: "ingredient", label: "pot", prediction: "pot",
      confidence: 0.75, visualEvidence: "metal pot", modelId: "qwen3.5:2b", verificationStatus: "rejected"
    });
    await app.store.putItem({
      pk: `MEDIA#${mediaId}`, sk: "AI_OBS#000002000#aobs_3", entityType: "AI_OBSERVATION",
      observationId: "aobs_3", detectionId: "aobs_3", videoId: mediaId, frameId: "vfr_20", userId,
      timestampSec: 20, timestampFormatted: "00:20.0", category: "stage", label: "cooking", prediction: "cooking",
      confidence: 0.99, visualEvidence: "boiling in pot", modelId: "qwen3.5:2b", verificationStatus: "confirmed"
    });

    // Auth & isolation guards
    assert.equal((await call("POST", `/media/${mediaId}/recipe-draft`, { body: {} })).status, 401);
    assert.equal((await call("POST", `/media/${mediaId}/recipe-draft`, { token: otherToken, body: {} })).status, 403);

    // Owner generates draft
    const draftRes = await call("POST", `/media/${mediaId}/recipe-draft`, { token, body: {} });
    assert.equal(draftRes.status, 200);
    const draft = draftRes.json.data;
    assert.equal(draft.readyToSave, true);
    assert.deepEqual(draft.ingredients.map((i) => i.name), ["Tomatoes"]);
    assert.equal(draft.sourceVideo.rejectedExcludedCount, 1);

    // Save edited draft through existing POST /recipes API
    const saveRes = await call("POST", "/recipes", {
      token,
      body: {
        title: "Spicy Momo Chutney (Verified)",
        description: draft.description,
        cuisine: "Indo-Tibetan",
        dishType: draft.dishType,
        servings: 4,
        visibility: "public",
        sourceVideo: draft.sourceVideo,
        ingredients: [
          {
            name: draft.ingredients[0].name,
            quantity: 3,
            unit: "medium",
            provenance: "user_confirmed",
            quantitySource: "user_supplied",
            quantityConfidence: "high",
            evidenceRefs: draft.ingredients[0].evidenceRefs
          },
          {
            name: "Salt",
            quantity: null,
            andaazUnit: "1 chutki",
            provenance: "user_supplied",
            quantitySource: "user_supplied",
            quantityConfidence: "medium"
          }
        ],
        stages: draft.stages.map((s) => ({
          name: s.name,
          instruction: s.instruction,
          expectedDurationSec: s.expectedDurationSec,
          heatLevel: s.heatLevel,
          provenance: s.provenance,
          evidenceRefs: s.evidenceRefs
        }))
      }
    });
    assert.equal(saveRes.status, 201);
    const saved = saveRes.json.data;
    assert.equal(saved.sourceVideo.mediaId, mediaId);
    assert.equal(saved.ingredients[0].provenance, "user_confirmed");
    assert.equal(saved.ingredients[0].quantitySource, "user_supplied");
    assert.equal(saved.ingredients[0].evidenceRefs[0].frameId, "vfr_20");
    assert.equal(saved.ingredients[1].provenance, "user_supplied");

    // Visible in My Recipes (scope=mine)
    const listRes = await call("GET", "/recipes?scope=mine", { token });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json.data.items.some((r) => r.recipeId === saved.recipeId && r.sourceVideo?.mediaId === mediaId));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("video analysis performance optimizations: compact schema, longest-edge resize, smart hash selection, temporal gate, frame cache & lightweight polling", async () => {
  // 1. Compact schema removes approxQuantity while preserving core evidence fields
  assert.equal(VISION_JSON_SCHEMA.properties.ingredients.items.properties.approxQuantity, undefined);
  assert.ok(VISION_JSON_SCHEMA.properties.ingredients.items.properties.visualEvidence);
  assert.ok(VISION_JSON_SCHEMA.properties.actions);
  assert.ok(VISION_JSON_SCHEMA.properties.stage);
  assert.equal(typeof VISION_PROMPT_VERSION, "string");

  // 2. Longest-edge resizing preserves aspect ratio for both portrait (9:16) and landscape (16:9)
  assert.deepEqual(computeLongestEdgeDimensions(480, 854, 256), { width: 144, height: 256 });
  assert.deepEqual(computeLongestEdgeDimensions(1920, 1080, 256), { width: 256, height: 144 });
  assert.match(buildLongestEdgeFfmpegFilter(256), /if\(gte\(iw,ih\)/);

  // 3. Perceptual-hash smart frame selection prioritizes high-change transition frames inside each bucket
  const hashedFrames = [
    { frameId: "f0", perceptualHash: "0000000000000000" },
    { frameId: "f1", perceptualHash: "0000000000000001" }, // static (dist 1)
    { frameId: "f2", perceptualHash: "00000ffff0000000" }, // same-scene motion (dist 17)
    { frameId: "f3", perceptualHash: "00000ffff0000001" }, // static (dist 1)
    { frameId: "f4", perceptualHash: "00000ffff0000003" }  // last frame
  ];
  const smart3 = selectSampleFrames(hashedFrames, 3);
  assert.deepEqual(smart3.map((f) => f.frameId), ["f0", "f2", "f4"]);

  // 4. Conditional 2-frame temporal comparison skips static pairs (<= 6 bits) AND hard scene cuts (> 30 bits)
  assert.equal(shouldUseTemporalPair(hashedFrames[0], hashedFrames[1]), false);
  assert.equal(shouldUseTemporalPair(hashedFrames[1], hashedFrames[2]), true);
  assert.equal(
    shouldUseTemporalPair({ frameId: "a", perceptualHash: "0000000000000000" }, { frameId: "b", perceptualHash: "ffff00000fffffff" }),
    false,
    "Hard scene cuts must skip 2-frame pairing to stop cross-frame bleeding"
  );
  assert.equal(shouldUseTemporalPair({ frameId: "a" }, { frameId: "b" }), true); // missing hash safe fallback

  // 5. Frame-level caching (preserves user verifications across expansion, invalidates on force: true) + lightweight polling
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-va-perf-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "video-perf-cache-test-secret-at-least-32-chars!!"
  });
  const store = createStore(config);

  let modelCalls = 0;
  let temporalCalls = 0;
  const fakeProvider = {
    id: "ollama_vlm",
    name: "Perf Test VLM",
    modelId: "qwen3.5:2b",
    modelVersion: "qwen3.5:2b (Q8_0)",
    costTier: "free_local",
    supportsTemporalMultiFrame: true,
    async checkAvailability() { return { available: true, modelId: "qwen3.5:2b" }; },
    async analyzeFrame({ timestampSec, prevImageBuffer }) {
      modelCalls += 1;
      if (prevImageBuffer) temporalCalls += 1;
      return {
        provider: "ollama_vlm",
        modelId: "qwen3.5:2b",
        modelVersion: "qwen3.5:2b (Q8_0)",
        latencyMs: 40,
        temporalContextUsed: Boolean(prevImageBuffer),
        provenanceClass: "model_prediction",
        ingredients: [{ name: `ing_${timestampSec}`, visibility: "clear", isAmbiguous: false, confidence: 0.9, visualEvidence: "visible" }],
        utensils: [{ name: "pan", confidence: 0.9, visualEvidence: "metal pan" }],
        actions: prevImageBuffer ? [{ name: "stirring", evidenceType: "temporal_motion", temporalContextUsed: true, confidence: 0.85, visualEvidence: "motion" }] : [],
        stage: { name: "cooking", confidence: 0.9, reason: "heating" },
        sceneSummary: `Frame ${timestampSec}s`
      };
    }
  };

  const va = createVideoAnalysisModule({
    store,
    config,
    providerRegistry: createVisionProviderRegistry({ customProviders: { ollama_vlm: fakeProvider } })
  });

  try {
    const user = { userId: "usr_perf" };
    await store.putItem({
      pk: "MEDIA#med_perf", sk: "META", entityType: "MEDIA",
      mediaId: "med_perf", userId: user.userId, kind: "video", purpose: "cooking_video",
      mimeType: "video/mp4", sizeBytes: 1000, fileName: "momo.mp4",
      s3Bucket: "andaazse7319", s3Key: "users/usr_perf/videos/med_perf.mp4",
      status: "uploaded", createdAt: new Date().toISOString()
    });

    const framesSeed = [
      { id: "vfr_0", ts: 0, hash: "0000000000000000" },
      { id: "vfr_1", ts: 5, hash: "0000000000000001" },  // static from vfr_0 (dist 1 -> single frame!)
      { id: "vfr_2", ts: 10, hash: "00000ffff0000000" }  // same-scene motion from vfr_1 (dist 17 -> 2-frame temporal!)
    ];
    for (const f of framesSeed) {
      const k = `users/usr_perf/frames/med_perf/thumb_${f.id}.jpg`;
      const full = path.join(tmpDir, k);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, TINY_JPEG);
      await store.putItem({
        pk: "MEDIA#med_perf",
        sk: `EXTRACTED_FRAME#${String(f.ts * 100).padStart(9, "0")}#${f.id}`,
        entityType: "EXTRACTED_FRAME",
        frameId: f.id, videoId: "med_perf", mediaId: "med_perf", userId: user.userId,
        timestampSec: f.ts, timestampMs: f.ts * 1000, timestampFormatted: `00:${String(f.ts).padStart(2, "0")}.0`,
        perceptualHash: f.hash,
        thumbnailLocation: { key: k, bucket: "andaazse7319" },
        imageLocation: { key: k, bucket: "andaazse7319" },
        processingStatus: "extracted"
      });
    }

    // Run 1: 2 frames (vfr_0 + vfr_2) -> 2 inference calls, 1 temporal (vfr_2)
    const run1 = await va.enqueueAnalysis("med_perf", user, { maxFramesToAnalyze: 2, mode: "sync" });
    assert.equal(run1.framesAnalyzed, 2);
    assert.equal(run1.cachedFramesReused, 0);
    assert.equal(modelCalls, 2);
    assert.equal(temporalCalls, 1);

    // User confirms an observation from vfr_0
    const a1 = await va.getMediaAnalysis("med_perf", user);
    const vfr0Ing = a1.observations.find((o) => o.frameId === "vfr_0" && o.category === "ingredient");
    await va.verifyObservation("med_perf", vfr0Ing.observationId, user, { verificationStatus: "confirmed" });

    // Run 2: expand to 3 frames (vfr_0, vfr_1, vfr_2) with force=false -> reuses vfr_0 & vfr_2 from cache, runs ONLY vfr_1 (single frame since static!)
    const run2 = await va.enqueueAnalysis("med_perf", user, { maxFramesToAnalyze: 3, mode: "sync" });
    assert.equal(run2.framesAnalyzed, 3);
    assert.equal(run2.cachedFramesReused, 2);
    assert.equal(run2.temporalFramesSkippedStatic, 1);
    assert.equal(modelCalls, 3, "Only 1 uncached frame (vfr_1) should have invoked the model");
    assert.equal(temporalCalls, 1, "Static vfr_1 should skip redundant 2-frame temporal input");

    // User's confirmation on cached vfr_0 observation was preserved!
    const a2 = await va.getMediaAnalysis("med_perf", user);
    const preserved = a2.observations.find((o) => o.observationId === vfr0Ing.observationId);
    assert.equal(preserved?.verificationStatus, "confirmed");

    // Run 3: force=true invalidates cache completely -> 3 fresh model calls
    const run3 = await va.enqueueAnalysis("med_perf", user, { maxFramesToAnalyze: 3, mode: "sync", force: true });
    assert.equal(run3.cachedFramesReused, 0);
    assert.equal(modelCalls, 6);

    // Lightweight polling check while job is analyzing
    await store.putItem({
      pk: "AI_JOB#aijob_light", sk: "META", entityType: "AI_JOB",
      jobId: "aijob_light", mediaId: "med_perf", userId: user.userId,
      status: "analyzing", framesAnalyzed: 1, totalFramesToAnalyze: 3
    });
    const lightRes = await va.getJob("aijob_light", user, "http://127.0.0.1:3000", { lightweight: true });
    assert.equal(lightRes.lightweight, true);
    assert.ok(lightRes.partialAnalysis?.summary);
    assert.equal(lightRes.analysis, undefined, "Lightweight poll must not assemble full thumbnail-signed analysis while running");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("videoAnalysis resilience: stale-job recovery, duplicate prevention & workerHint clearing", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-va-recover-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "video-analysis-recovery-secret-32-chars!!"
  });
  const baseStore = createStore(config);
  const analyzingHints = [];
  const store = {
    ...baseStore,
    async putItem(item) {
      if (item.entityType === "AI_JOB" && item.status === "analyzing") {
        analyzingHints.push(item.workerHint);
      }
      return baseStore.putItem(item);
    }
  };

  const fakeProvider = {
    id: "ollama_vlm",
    name: "Recovery Test VLM",
    modelId: "qwen3.5:2b",
    modelVersion: "qwen3.5:2b (Q8_0)",
    costTier: "free_local",
    async checkAvailability() { return { available: true, modelId: "qwen3.5:2b" }; },
    async analyzeFrame({ timestampSec }) {
      return {
        provider: "ollama_vlm",
        modelId: "qwen3.5:2b",
        modelVersion: "qwen3.5:2b (Q8_0)",
        latencyMs: 25,
        provenanceClass: "model_prediction",
        ingredients: [{ name: "tomato", visibility: "clear", isAmbiguous: false, confidence: 0.9, visualEvidence: "red tomato" }],
        utensils: [{ name: "pan", confidence: 0.9, visualEvidence: "metal pan" }],
        actions: [],
        stage: { name: "cooking", confidence: 0.88, reason: "heating" },
        sceneSummary: `Frame ${timestampSec}s`
      };
    }
  };

  const va = createVideoAnalysisModule({
    store,
    config,
    staleJobTimeoutMs: 5000,
    providerRegistry: createVisionProviderRegistry({ customProviders: { ollama_vlm: fakeProvider } })
  });

  try {
    const user = { userId: "usr_airec" };
    await baseStore.putItem({
      pk: "MEDIA#med_airec", sk: "META", entityType: "MEDIA",
      mediaId: "med_airec", userId: user.userId, kind: "video", purpose: "cooking_video",
      mimeType: "video/mp4", sizeBytes: 1000, fileName: "momo.mp4",
      s3Bucket: "andaazse7319", s3Key: "users/usr_airec/videos/med_airec.mp4",
      status: "uploaded", createdAt: new Date().toISOString()
    });

    const k = "users/usr_airec/frames/med_airec/thumb_001.jpg";
    fs.mkdirSync(path.dirname(path.join(tmpDir, k)), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, k), TINY_JPEG);
    await baseStore.putItem({
      pk: "MEDIA#med_airec",
      sk: "EXTRACTED_FRAME#000000000#vfr_1",
      entityType: "EXTRACTED_FRAME",
      frameId: "vfr_1", videoId: "med_airec", mediaId: "med_airec", userId: user.userId,
      timestampSec: 0, timestampMs: 0, timestampFormatted: "00:00.0",
      thumbnailLocation: { storageProvider: "local", bucket: "andaazse7319", key: k },
      imageLocation: { storageProvider: "local", bucket: "andaazse7319", key: k },
      processingStatus: "extracted"
    });

    // 1. Fresh active analyzing job prevents duplicates
    const freshTs = new Date().toISOString();
    const stuckJobId = "aijob_freshactive1";
    const activeDoc = {
      pk: `AI_JOB#${stuckJobId}`,
      sk: "META",
      entityType: "AI_JOB",
      jobId: stuckJobId,
      mediaId: "med_airec",
      userId: user.userId,
      status: "analyzing",
      maxFramesToAnalyze: 6,
      workerHint: "Queued for out-of-band AI worker",
      createdAt: freshTs,
      startedAt: freshTs,
      updatedAt: freshTs
    };
    await baseStore.putItem(activeDoc);
    await baseStore.putItem({
      ...activeDoc,
      pk: "MEDIA#med_airec",
      sk: `AI_JOB#${freshTs}#${stuckJobId}`,
      entityType: "MEDIA_AI_JOB_INDEX"
    });

    const dup = await va.enqueueAnalysis("med_airec", user, { mode: "queue_only" });
    assert.equal(dup.alreadyInProgress, true);
    assert.equal(dup.jobId, stuckJobId);

    // 2. Make active job stale -> enqueueAnalysis marks it WORKER_INTERRUPTED and queues a replacement
    const staleTs = new Date(Date.now() - 60_000).toISOString();
    await baseStore.putItem({ ...activeDoc, updatedAt: staleTs });
    await baseStore.putItem({
      ...activeDoc,
      pk: "MEDIA#med_airec",
      sk: `AI_JOB#${freshTs}#${stuckJobId}`,
      entityType: "MEDIA_AI_JOB_INDEX",
      updatedAt: staleTs
    });

    const recovered = await va.enqueueAnalysis("med_airec", user, { mode: "queue_only" });
    assert.equal(recovered.alreadyInProgress, false);
    assert.equal(recovered.status, "queued");
    assert.notEqual(recovered.jobId, stuckJobId);

    const oldAi = await baseStore.getItem(`AI_JOB#${stuckJobId}`, "META");
    assert.equal(oldAi.status, "failed");
    assert.equal(oldAi.errorCode, "WORKER_INTERRUPTED");
    assert.equal(oldAi.workerHint, null);

    // 3. Process recovered job and verify stale workerHint is cleared on transition to analyzing
    const queuedAi = await baseStore.getItem(`AI_JOB#${recovered.jobId}`, "META");
    await baseStore.putItem({ ...queuedAi, workerHint: "Queued for out-of-band AI worker" });
    const [done] = await va.processQueuedAnalysisJobs({ limit: 5 });
    assert.equal(done.status, "completed");
    assert.equal(done.workerHint, null);
    assert.ok(analyzingHints.length >= 1 && analyzingHints.every((h) => h === null));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("vision grounding guardrails: blocks label hallucinations, implied utensils, utensil-as-ingredient, white-powder overconfidence & temporal duplicates", async () => {
  // 1. Reproduce every observed bread-puff hallucination in raw model output and verify guardrails neutralize all of them
  const noisyRaw = {
    ingredients: [
      { name: "Ghee", visibility: "clearly_visible", evidenceSource: "visual", confidence: 0.95, visualEvidence: "label text" },
      { name: "Flour", visibility: "clearly_visible", evidenceSource: "visual", confidence: 0.95, visualEvidence: "white powder on tray" },
      { name: "Eggs", visibility: "partially_visible", evidenceSource: "visual", confidence: 0.92, visualEvidence: "yellow yolks partially visible" },
      { name: "Pot", visibility: "partially_visible", evidenceSource: "visual", confidence: 0.87, visualEvidence: "white ceramic pot with handle" },
      { name: "Salt", visibility: "clearly_visible", evidenceSource: "inferred", confidence: 0.85, visualEvidence: "expected in recipe" }
    ],
    utensils: [
      { name: "Pan (implied)", visibility: "clearly_visible", confidence: 0.92, visualEvidence: "cooking surface under tray" },
      { name: "Knife (implied)", visibility: "partially_visible", confidence: 0.78, visualEvidence: "implied off-screen tool" },
      { name: "Serving Platter", visibility: "clearly_visible", confidence: 100, visualEvidence: "black rectangular platter" }
    ],
    textEvidence: [
      { text: "Bread Puff", source: "caption_overlay" },
      { text: "bread puff", source: "packaging_label" },
      { text: "cooking frame at 00:15.0", source: "caption_overlay" }
    ],
    actions: [
      { name: "none", evidenceType: "static_uncertain", confidence: 95, visualEvidence: "holding tray" }
    ],
    stage: { name: "preparation", confidence: 0.99, reason: "bread puff displayed on tray" },
    sceneSummary: "Woman holding platter of bread puffs."
  };

  const norm = normalizeVisionOutput(noisyRaw, {
    provider: "ollama_vlm",
    modelId: "qwen3.5:2b",
    latencyMs: 100,
    temporalContextUsed: false
  });

  // Ghee from "label text" must NEVER be a visual ingredient — moved to textEvidence!
  assert.ok(!norm.ingredients.some((i) => i.name === "ghee"));
  assert.ok(norm.textEvidence.some((t) => t.name === "ghee" && t.evidenceBasis === "text_only" && t.confidence <= 0.48));
  // Duplicate "Bread Puff" / "bread puff" textEvidence deduplicated to 1 entry; prompt-echo timestamp stripped
  assert.equal(norm.textEvidence.filter((t) => t.name === "bread puff").length, 1);
  assert.ok(!norm.textEvidence.some((t) => /00:15\.0|cooking frame/i.test(t.text)));

  // Inferred recipe ingredient ("salt") dropped completely
  assert.ok(!norm.ingredients.some((i) => i.name === "salt"));

  // "Pot" must NEVER remain in ingredients; reclassified into utensils cleanly
  assert.ok(!norm.ingredients.some((i) => i.name === "pot"));
  assert.ok(norm.utensils.some((u) => u.name === "pot" && u.visibilityState === "partially_visible" && u.confidence <= 0.58));

  // Unverified "Flour" from "white powder" downgraded to uncertain (<= 0.42), never clear 95%!
  const flour = norm.ingredients.find((i) => i.name === "flour");
  assert.equal(flour.visibilityState, "uncertain");
  assert.equal(flour.confidenceBand, "low");
  assert.ok(flour.confidence <= 0.42);

  // Partially visible "Eggs" capped at <= 0.58 (medium), never 92%!
  const eggs = norm.ingredients.find((i) => i.name === "eggs");
  assert.equal(eggs.visibilityState, "partially_visible");
  assert.equal(eggs.confidenceBand, "medium");
  assert.ok(eggs.confidence <= 0.58);

  // Implied utensils ("pan (implied)", "knife (implied)") dropped completely!
  assert.ok(!norm.utensils.some((u) => /pan|knife/i.test(u.name)));
  const platter = norm.utensils.find((u) => u.name === "serving platter");
  assert.equal(platter.visibilityState, "clearly_visible");
  assert.equal(platter.confidence, 0.82); // 100 normalized & capped at 0.82
  assert.equal(platter.confidenceCalibrated, false);

  // Finished-dish showcase stage ("displayed on tray" with no active motion) corrected to serving
  assert.equal(norm.stage.name, "serving");
  assert.ok(norm.stage.confidence <= 0.82);

  // 2. Nearby-frame duplicate suppression across utensils, actions & text_evidence + recipeDraft excludes text_evidence
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-va-dedupe-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "vision-grounding-dedupe-test-secret-32-chars!!"
  });
  const store = createStore(config);

  const fakeProvider = {
    id: "ollama_vlm",
    name: "Dedupe VLM",
    modelId: "qwen3.5:2b",
    modelVersion: "qwen3.5:2b (Q8_0)",
    costTier: "free_local",
    supportsTemporalMultiFrame: true,
    async checkAvailability() { return { available: true, modelId: "qwen3.5:2b" }; },
    async analyzeFrame({ timestampSec }) {
      return {
        provider: "ollama_vlm",
        modelId: "qwen3.5:2b",
        modelVersion: "qwen3.5:2b (Q8_0)",
        latencyMs: 20,
        temporalContextUsed: false,
        provenanceClass: "model_prediction",
        ingredients: [],
        utensils: [{ name: timestampSec === 0 ? "serving tray" : "platter", visibility: "clear", visibilityState: "clearly_visible", confidence: 0.8, confidenceBand: "high", visualEvidence: "black tray" }],
        textEvidence: [{ text: "Bread Puff", name: "bread puff", source: "caption_overlay", evidenceBasis: "text_only", confidence: 0.45, visualEvidence: 'on-screen caption text: "Bread Puff"' }],
        actions: [],
        stage: { name: "serving", confidence: 0.8, reason: "holding platter" },
        sceneSummary: "Holding platter"
      };
    }
  };

  const va = createVideoAnalysisModule({
    store,
    config,
    providerRegistry: createVisionProviderRegistry({ customProviders: { ollama_vlm: fakeProvider } })
  });

  try {
    const user = { userId: "usr_dedupe" };
    await store.putItem({
      pk: "MEDIA#med_dup", sk: "META", entityType: "MEDIA",
      mediaId: "med_dup", userId: user.userId, kind: "video", purpose: "cooking_video",
      mimeType: "video/mp4", sizeBytes: 1000, fileName: "bread_puff.mp4",
      s3Bucket: "andaazse7319", s3Key: "users/usr_dedupe/videos/med_dup.mp4",
      status: "uploaded", createdAt: new Date().toISOString()
    });
    for (const [idx, ts] of [[1, 0], [2, 5]]) {
      const k = `users/usr_dedupe/frames/med_dup/frame_00${idx}.jpg`;
      fs.mkdirSync(path.dirname(path.join(tmpDir, k)), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, k), TINY_JPEG);
      await store.putItem({
        pk: "MEDIA#med_dup",
        sk: `EXTRACTED_FRAME#${String(ts * 100).padStart(9, "0")}#vfr_${idx}`,
        entityType: "EXTRACTED_FRAME",
        frameId: `vfr_${idx}`, videoId: "med_dup", mediaId: "med_dup", userId: user.userId,
        timestampSec: ts, timestampMs: ts * 1000, timestampFormatted: `00:0${ts}.0`,
        perceptualHash: idx === 1 ? "0000000000000000" : "00000ffff0000000",
        imageLocation: { storageProvider: "local", bucket: "andaazse7319", key: k },
        thumbnailLocation: { storageProvider: "local", bucket: "andaazse7319", key: k },
        processingStatus: "extracted"
      });
    }

    const done = await va.enqueueAnalysis("med_dup", user, { mode: "sync" });
    assert.equal(done.nearbyDuplicatesSkipped, 2, "Duplicate platter + duplicate Bread Puff caption at 5s must be deduplicated");

    const analysis = await va.getMediaAnalysis("med_dup", user, "http://127.0.0.1:3000");
    assert.equal(analysis.summary.utensils.length, 1);
    assert.equal(analysis.summary.textEvidence.length, 1);
    assert.equal(analysis.summary.ingredients.length, 0);

    // Even if a text_evidence row is confirmed, buildRecipeDraftFromAnalysis must NOT treat text_evidence as a visual ingredient
    const teObs = analysis.observations.find((o) => o.category === "text_evidence");
    await va.verifyObservation("med_dup", teObs.observationId, user, { verificationStatus: "confirmed" });
    const afterVerify = await va.getMediaAnalysis("med_dup", user, "http://127.0.0.1:3000");
    const draft = buildRecipeDraftFromAnalysis(afterVerify);
    assert.equal(draft.ingredients.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v4 vision quality: rejects synonym-list/empty/repetitive evidence, enforces visibility-confidence consistency, keeps cookware distinct & preserves temporal actions", async () => {
  // 1. Malformed visualEvidence validation
  assert.equal(validateVisualEvidence("").reason, "empty");
  assert.equal(validateVisualEvidence("plate tray platter dish serving bowl container vessel utensil spoon spatula knife").reason, "synonym_list");
  assert.equal(validateVisualEvidence("platter platters plate").reason, "repetitive");
  assert.equal(validateVisualEvidence("spoon spoon utensil").reason, "repetitive");
  assert.equal(validateVisualEvidence("cooking frame at 00:15.0").reason, "prompt_echo");
  assert.equal(validateVisualEvidence("beige cooking pot with wooden handles on stove").valid, true);

  // 2. normalizeVisionOutput rejects malformed evidence & enforces conservative certainty on "pale chopped pieces"
  const norm = normalizeVisionOutput({
    ingredients: [
      { name: "potatoes", visibility: "clearly_visible", evidenceSource: "visual", confidence: 0.95, visualEvidence: "pale chopped pieces on plate" },
      { name: "oil/fat", visibility: "clearly_visible", evidenceSource: "visual", confidence: 0.9, visualEvidence: "yellow liquid in pan" },
      { name: "garlic", visibility: "clearly_visible", evidenceSource: "visual", confidence: 0.9, visualEvidence: "" }
    ],
    utensils: [
      { name: "plate", visibility: "clearly_visible", confidence: 1, visualEvidence: "plate tray platter dish serving bowl container vessel utensil spoon spatula knife" },
      { name: "kadhai", visibility: "clearly_visible", confidence: 0.95, visualEvidence: "beige cooking pot with wooden handles on stove" },
      { name: "serving plate", visibility: "clearly_visible", confidence: 0.92, visualEvidence: "small black square plate in hand" },
      { name: "mixing bowl", visibility: "clearly_visible", confidence: 0.88, visualEvidence: "steel mixing bowl on counter" },
      { name: "spoon", visibility: "clearly_visible", confidence: 0.9, visualEvidence: "" }
    ],
    textEvidence: [],
    actions: [
      { name: "stirring", evidenceType: "visible_process", confidence: 0.9, visualEvidence: "" },
      { name: "frying", evidenceType: "temporal_motion", confidence: 0.95, visualEvidence: "golden puff bubbling in hot oil" }
    ],
    stage: { name: "cooking", confidence: 0.95, reason: "frying puffs in kadhai" },
    sceneSummary: "Frying bread puff in kadhai."
  }, { provider: "ollama_vlm", modelId: "qwen3.5:2b", latencyMs: 50, temporalContextUsed: true });

  // Potatoes backed by "pale chopped pieces" MUST be downgraded to partially_visible (<= 0.58), never clearly_visible!
  const potatoes = norm.ingredients.find((i) => i.name === "potatoes");
  assert.equal(potatoes.visibilityState, "partially_visible");
  assert.equal(potatoes.confidenceBand, "medium");
  assert.equal(potatoes.isAmbiguous, true);
  assert.ok(potatoes.confidence <= 0.58);

  // Generic "oil/fat" stays uncertain (<= 0.42), never clearly_visible!
  const oil = norm.ingredients.find((i) => i.name === "oil/fat");
  assert.equal(oil.visibilityState, "uncertain");
  assert.equal(oil.confidenceBand, "low");
  assert.ok(oil.confidence <= 0.42);

  // Empty-evidence garlic, synonym-list plate, empty-evidence spoon, and empty-evidence stirring are rejected!
  assert.ok(!norm.ingredients.some((i) => i.name === "garlic"));
  assert.ok(!norm.utensils.some((u) => u.name === "plate" || u.name === "spoon"));
  assert.deepEqual(norm.actions.map((a) => a.name), ["frying"]);

  // Cookware vessel (kadhai), serving plate, and mixing bowl remain distinct utensils!
  assert.deepEqual(norm.utensils.map((u) => u.name), ["kadhai", "serving plate", "mixing bowl"]);
  assert.notEqual(canonicalEntityKey("kadhai"), canonicalEntityKey("serving plate"));
  assert.notEqual(canonicalEntityKey("kadhai"), canonicalEntityKey("mixing bowl"));
  assert.notEqual(canonicalEntityKey("serving plate"), canonicalEntityKey("mixing bowl"));

  // 3. Certainty consistency invariant prevents uncertain/low-confidence observations from becoming clearly_visible in summary
  const lowCheck = enforceCertaintyConsistency({ visibilityState: "clearly_visible", confidence: 0.55 });
  assert.equal(lowCheck.visibilityState, "partially_visible");
  assert.equal(lowCheck.confidenceBand, "medium");
  assert.equal(lowCheck.isAmbiguous, true);

  const summary = summarizeObservations([
    {
      observationId: "o1", frameId: "f4", timestampSec: 15, timestampFormatted: "00:15.0",
      category: "ingredient", label: "potatoes", visibility: "clear", visibilityState: "clearly_visible",
      isAmbiguous: true, confidence: 0.58, visualEvidence: "pale chopped pieces on plate", verificationStatus: "unverified"
    }
  ]);
  assert.equal(summary.ingredients[0].visibilityState, "partially_visible");
  assert.equal(summary.ingredients[0].confidenceBand, "medium");
  assert.equal(summary.ingredients[0].isAmbiguous, true);

  // 4. Single-frame action at t=10s must NOT suppress a 2-frame temporal_motion action at t=15s
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-va-act-"));
  const config = loadConfig({
    NODE_ENV: "test", STORAGE_BACKEND: "local", LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir, JWT_SECRET: "v4-temporal-action-test-secret-32-chars!!"
  });
  const store = createStore(config);
  const actProvider = {
    id: "ollama_vlm", name: "Act VLM", modelId: "qwen3.5:2b", modelVersion: "qwen3.5:2b (Q8_0)",
    costTier: "free_local", supportsTemporalMultiFrame: true,
    async checkAvailability() { return { available: true, modelId: "qwen3.5:2b" }; },
    async analyzeFrame({ timestampSec, prevImageBuffer }) {
      const temporal = Boolean(prevImageBuffer);
      return {
        provider: "ollama_vlm", modelId: "qwen3.5:2b", modelVersion: "qwen3.5:2b (Q8_0)", latencyMs: 15,
        temporalContextUsed: temporal, provenanceClass: "model_prediction",
        ingredients: [], utensils: [], textEvidence: [],
        actions: [{
          name: "stirring",
          evidenceType: temporal ? "temporal_motion" : "visible_process",
          temporalContextUsed: temporal,
          confidence: temporal ? 0.78 : 0.72,
          confidenceBand: "high",
          visibility: "clear", visibilityState: "clearly_visible",
          visualEvidence: temporal ? "wooden spatula moved across kadhai" : "spoon held in pot"
        }],
        stage: { name: "cooking", confidence: 0.8, reason: "stirring in pot" },
        sceneSummary: `Frame ${timestampSec}s`
      };
    }
  };
  const va = createVideoAnalysisModule({
    store, config, providerRegistry: createVisionProviderRegistry({ customProviders: { ollama_vlm: actProvider } })
  });
  try {
    const user = { userId: "usr_act" };
    await store.putItem({
      pk: "MEDIA#med_act", sk: "META", entityType: "MEDIA",
      mediaId: "med_act", userId: user.userId, kind: "video", purpose: "cooking_video",
      mimeType: "video/mp4", sizeBytes: 1000, fileName: "bread_puff.mp4",
      s3Bucket: "andaazse7319", s3Key: "users/usr_act/videos/med_act.mp4", status: "uploaded", createdAt: new Date().toISOString()
    });
    for (const [idx, ts, hash] of [[1, 10, "0000000000000000"], [2, 15, "00000ffff0000000"]]) {
      const k = `users/usr_act/frames/med_act/frame_${idx}.jpg`;
      fs.mkdirSync(path.dirname(path.join(tmpDir, k)), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, k), TINY_JPEG);
      await store.putItem({
        pk: "MEDIA#med_act", sk: `EXTRACTED_FRAME#${String(ts * 100).padStart(9, "0")}#vfr_${idx}`,
        entityType: "EXTRACTED_FRAME", frameId: `vfr_${idx}`, videoId: "med_act", mediaId: "med_act", userId: user.userId,
        timestampSec: ts, timestampMs: ts * 1000, timestampFormatted: `00:${ts}.0`, perceptualHash: hash,
        imageLocation: { storageProvider: "local", bucket: "andaazse7319", key: k },
        thumbnailLocation: { storageProvider: "local", bucket: "andaazse7319", key: k },
        processingStatus: "extracted"
      });
    }
    await va.enqueueAnalysis("med_act", user, { mode: "sync" });
    const a = await va.getMediaAnalysis("med_act", user, "http://127.0.0.1:3000");
    const stirObs = a.observations.filter((o) => o.category === "action" && o.label === "stirring");
    assert.equal(stirObs.length, 2, "Temporal-motion stirring at 15s must not be shadowed by single-frame stirring at 10s");
    assert.equal(stirObs[1].temporalContextUsed, true);
    assert.equal(a.summary.actions[0].temporalVerified, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v4.1 recognition: blocks zoom-out platter false stirring, supports rolling_dough/adding_ingredients, two-stage scan & ground-truth evaluator", () => {
  // 1. Schema places sceneSummary FIRST to anchor 2B VLM cookware/ingredient recall; v4.1 frozen as default with v4 fallback preserved
  assert.equal(VISION_PROMPT_PROFILE, "v4.1");
  assert.equal(VISION_PROMPT_VERSION, "v4.1_grounded");
  assert.match(buildCookingFramePrompt({ profile: "v4" }), /Explicitly check the stove\/foreground/i);
  assert.equal(VISION_JSON_SCHEMA.required[0], "sceneSummary");
  assert.ok(VISION_JSON_SCHEMA.properties.actions.items.properties.name.enum.includes("rolling_dough"));
  assert.ok(VISION_JSON_SCHEMA.properties.actions.items.properties.name.enum.includes("adding_ingredients"));

  // 2. Camera zoom-out on serving platter at 00:05.0 must NOT produce false stirring or cooking stage
  const zoomOutNorm = normalizeVisionOutput({
    sceneSummary: "Woman holding a black platter of golden-brown bread puffs in her kitchen.",
    utensils: [{ name: "serving platter", visibility: "clearly_visible", confidence: 0.95, visualEvidence: "black platter holding golden bread puffs" }],
    ingredients: [{ name: "bread puff", visibility: "clearly_visible", evidenceSource: "visual", confidence: 0.96, visualEvidence: "golden fried bread puffs on black platter" }],
    textEvidence: [{ text: "Bread Puff", source: "caption_overlay" }],
    actions: [{ name: "stirring", evidenceType: "temporal_motion", confidence: 0.9, visualEvidence: "active mixing of ingredients" }],
    stage: { name: "cooking", confidence: 0.92, reason: "Active stirring motion observed" }
  }, { provider: "ollama_vlm", modelId: "qwen3.5:2b", latencyMs: 40, temporalContextUsed: true });

  assert.equal(zoomOutNorm.actions.length, 0, "False stirring on serving platter zoom-out must be rejected");
  assert.equal(zoomOutNorm.stage.name, "serving", "Serving platter showcase with no stove/tool must normalize to serving");

  // 3. New cooking actions (rolling_dough & adding_ingredients) normalize cleanly including synonyms
  const rollNorm = normalizeVisionOutput({
    sceneSummary: "Woman rolling white bread slice with wooden rolling pin on marble board.",
    utensils: [{ name: "rolling pin", visibility: "clearly_visible", confidence: 0.9, visualEvidence: "wooden rolling pin held over bread" }],
    ingredients: [{ name: "bread", visibility: "clearly_visible", evidenceSource: "visual", confidence: 0.9, visualEvidence: "white bread slice on marble board" }],
    textEvidence: [],
    actions: [{ name: "rolling", evidenceType: "visible_process", confidence: 0.85, visualEvidence: "wooden rolling pin flattening bread slice" }],
    stage: { name: "preparation", confidence: 0.9, reason: "rolling bread slice flat" }
  }, { provider: "ollama_vlm", modelId: "qwen3.5:2b", latencyMs: 40, temporalContextUsed: false });
  assert.equal(rollNorm.actions[0].name, "rolling_dough");

  // 3b. Temporal time-gap guard rejects sparse pairs > 8s apart, and category-header utensil names normalize to concrete objects
  assert.equal(
    shouldUseTemporalPair({ frameId: "a", timestampSec: 60, perceptualHash: "0000000000000000" }, { frameId: "b", timestampSec: 90, perceptualHash: "00000ffff0000000" }),
    false,
    "Sparse frames > 8s apart must not be paired for temporal motion"
  );
  const catHeaderNorm = normalizeVisionOutput({
    sceneSummary: "Woman stirs food in beige wok with wooden spatula.",
    utensils: [
      { name: "(a) stove cookware", visibility: "clearly_visible", confidence: 0.9, visualEvidence: "Large beige wok-style pot on burner." },
      { name: "(d) handheld tools", visibility: "clearly_visible", confidence: 0.9, visualEvidence: "Wooden spatula held in hand." }
    ],
    ingredients: [], textEvidence: [], actions: [],
    stage: { name: "cooking", confidence: 0.9, reason: "stirring on stove" }
  }, { provider: "ollama_vlm", modelId: "qwen3.5:2b", latencyMs: 30, temporalContextUsed: false });
  assert.deepEqual(catHeaderNorm.utensils.map((u) => u.name), ["kadhai", "wooden spatula"]);

  // 4. Two-stage scanVideoTimeline + diverse selectSampleFrames prevents back-to-back clustering on 24-frame video
  const mock24 = Array.from({ length: 24 }, (_, i) => ({
    frameId: `f${i}`,
    timestampSec: i * 5,
    perceptualHash: i < 6 ? "0000000000000000" : i < 12 ? "00000ffff0000000" : i < 18 ? "ffff000000000000" : "000000000000ffff"
  }));
  const scan = scanVideoTimeline(mock24);
  assert.equal(scan.frameCount, 24);
  assert.ok(scan.sceneCount >= 2);
  const picked6 = selectSampleFrames(mock24, 6);
  assert.equal(picked6.length, 6);
  for (let i = 1; i < picked6.length; i++) {
    assert.ok(picked6[i].timestampSec - picked6[i - 1].timestampSec >= 10, "Selected frames must stay temporally spread");
  }

  // 5. Reusable ground-truth evaluator loads fixture and computes exact precision/recall/F1
  const gt = JSON.parse(fs.readFileSync(path.resolve("test/fixtures/bread-puff-ground-truth.json"), "utf8"));
  assert.equal(gt.frames.length, 15);
  const score = evaluatePredictionsAgainstGroundTruth([
    { timestampSec: 0, category: "utensil", label: "serving platter", visibilityState: "clearly_visible", confidence: 0.82, isAmbiguous: false, visualEvidence: "black platter holding golden puffs" },
    { timestampSec: 0, category: "ingredient", label: "bread puff", visibilityState: "clearly_visible", confidence: 0.82, isAmbiguous: false, visualEvidence: "golden fried bread puffs on platter" },
    { timestampSec: 0, category: "text_evidence", label: "Bread Puff", visibilityState: "uncertain", confidence: 0.45, isAmbiguous: true, visualEvidence: 'on-screen caption text: "Bread Puff"' },
    { timestampSec: 0, category: "stage", label: "serving", visibilityState: "clearly_visible", confidence: 0.82, isAmbiguous: false, visualEvidence: "woman holding platter of puffs" }
  ], gt);
  assert.equal(score.evaluatedFrames, 1);
  assert.equal(score.overall.precision, 1);
  assert.equal(score.overall.recall, 1);
  assert.equal(score.stages.accuracy, 1);
  assert.equal(score.malformedEvidenceCount, 0);
  assert.equal(score.certaintyViolations, 0);
});
