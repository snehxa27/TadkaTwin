import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Readable } from "node:stream";
import { handler as rootLambdaHandler } from "../index.mjs";
import { createApp } from "../src/app.mjs";
import { loadConfig } from "../src/config.mjs";
import { createLocalServer } from "../src/server.mjs";
import { createLocalStore } from "../src/db/localStore.mjs";

function makeTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-api-test-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "api-integration-test-secret-at-least-32-chars!"
  });
  const app = createApp({ config });
  return {
    app,
    tmpDir,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true })
  };
}

async function invoke(handler, { method = "GET", path: reqPath = "/", body = null, token = null, query = {}, headers = {}, stage = null, isBase64Encoded = false } = {}) {
  const res = await handler({
    version: "2.0",
    rawPath: reqPath,
    queryStringParameters: query,
    headers: {
      host: "127.0.0.1:3000",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body && typeof body === "object" && !Buffer.isBuffer(body) ? { "content-type": "application/json" } : {}),
      ...headers
    },
    requestContext: {
      ...(stage ? { stage } : {}),
      http: { method, path: reqPath, sourceIp: "127.0.0.1" }
    },
    body: body === null
      ? null
      : Buffer.isBuffer(body)
        ? body.toString("base64")
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
    isBase64Encoded: Buffer.isBuffer(body) ? true : isBase64Encoded
  });

  const parsed = res.isBase64Encoded ? null : res.body ? JSON.parse(res.body) : null;
  return { status: res.statusCode, headers: res.headers, body: parsed, rawBody: res.body, isBase64Encoded: res.isBase64Encoded };
}

test("API: preserves original GET / endpoint, /health, and API Gateway stage prefix", async () => {
  const { app, cleanup } = makeTestApp();
  try {
    const root = await invoke(app.handler, { method: "GET", path: "/" });
    assert.equal(root.status, 200);
    assert.deepEqual(root.body, {
      success: true,
      message: "Andaaz Se API is running!",
      project: "Andaaz Se",
      version: "1.0.0"
    });

    const health = await invoke(app.handler, { method: "GET", path: "/health" });
    assert.equal(health.status, 200);
    assert.equal(health.body.data.infrastructure.dynamoTable, "AndaazSeData");
    assert.deepEqual(health.body.data.infrastructure.keySchema, { partitionKey: "pk", sortKey: "sk" });
    assert.equal(health.body.data.infrastructure.s3Bucket, "andaazse7319");

    const staged = await invoke(app.handler, { method: "GET", path: "/prod/health", stage: "prod" });
    assert.equal(staged.status, 200);
    assert.equal(staged.body.data.status, "ok");
  } finally {
    cleanup();
  }
});

test("API: full end-to-end cooking lifecycle across all 12 backend domains", async () => {
  const { app, cleanup } = makeTestApp();
  try {
    // 1. Auth: Register, login, refresh, profile update
    const reg = await invoke(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: {
        email: "sneha@andaazse.in",
        password: "StrongPassword!123",
        name: "Sneha",
        kitchenRegion: "North India",
        handSize: "small"
      }
    });
    assert.equal(reg.status, 201);
    const token = reg.body.data.tokens.accessToken;
    const refreshToken = reg.body.data.tokens.refreshToken;
    assert.ok(token);

    // Duplicate registration rejected
    const dupReg = await invoke(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: { email: "sneha@andaazse.in", password: "StrongPassword!123", name: "Sneha" }
    });
    assert.equal(dupReg.status, 409);

    const login = await invoke(app.handler, {
      method: "POST",
      path: "/auth/login",
      body: { email: "sneha@andaazse.in", password: "StrongPassword!123" }
    });
    assert.equal(login.status, 200);

    const refreshed = await invoke(app.handler, {
      method: "POST",
      path: "/auth/refresh",
      body: { refreshToken }
    });
    assert.equal(refreshed.status, 200);

    const mePatch = await invoke(app.handler, {
      method: "PATCH",
      path: "/auth/me",
      token,
      body: { kitchenRegion: "Delhi NCR" }
    });
    assert.equal(mePatch.status, 200);
    assert.equal(mePatch.body.data.kitchenRegion, "Delhi NCR");

    // 2. Recipes: Create, list, get scaled, update
    const createdRecipe = await invoke(app.handler, {
      method: "POST",
      path: "/recipes",
      token,
      body: {
        title: "Dadi's Dal Tadka",
        description: "Comforting yellow toor dal finished with smoky ghee tadka",
        cuisine: "North Indian",
        dishType: "dal",
        difficulty: "easy",
        servings: 2,
        prepTimeMin: 10,
        cookTimeMin: 25,
        visibility: "public",
        lineage: "Dadi's kitchen",
        tags: ["dal", "comfort", "tadka"],
        ingredients: [
          { name: "Toor dal", quantity: 120, unit: "g", andaazUnit: "1 katori" },
          { name: "Red chili powder", quantity: 1, unit: "tsp", andaazUnit: "1 chamach" },
          { name: "Hing", quantity: null, andaazUnit: "1 chutki" },
          { name: "Salt", quantity: 1, unit: "tsp", andaazUnit: "swad anusar" }
        ],
        stages: [
          {
            name: "Pressure cook dal",
            instruction: "Boil washed toor dal with haldi and water until soft",
            expectedDurationSec: 600,
            heatLevel: "medium",
            sensoryCues: ["soft_mashable_grains"]
          },
          {
            name: "Bhunna & ghee tadka",
            instruction: "Sizzle jeera, hing, garlic and chili in hot ghee",
            expectedDurationSec: 180,
            heatLevel: "low",
            sensoryCues: ["mustard_splutter", "oil_separation"]
          }
        ]
      }
    });
    assert.equal(createdRecipe.status, 201);
    const recipeId = createdRecipe.body.data.recipeId;

    const scaledRecipe = await invoke(app.handler, {
      method: "GET",
      path: `/recipes/${recipeId}`,
      token,
      query: { servings: "4" }
    });
    assert.equal(scaledRecipe.status, 200);
    assert.equal(scaledRecipe.body.data.ingredients[0].quantity, 240);

    const listedRecipes = await invoke(app.handler, {
      method: "GET",
      path: "/recipes",
      token,
      query: { q: "tadka", dishType: "dal" }
    });
    assert.equal(listedRecipes.status, 200);
    assert.equal(listedRecipes.body.data.total, 1);

    // 3. Cooking Sessions + Stage Tracking
    const startedSession = await invoke(app.handler, {
      method: "POST",
      path: "/sessions",
      token,
      body: { recipeId, servings: 2 }
    });
    assert.equal(startedSession.status, 201);
    const sessionId = startedSession.body.data.sessionId;
    const stage1Id = startedSession.body.data.stages[0].stageId;
    const stage2Id = startedSession.body.data.stages[1].stageId;
    assert.equal(startedSession.body.data.stages[0].status, "in_progress");
    assert.equal(startedSession.body.data.stages[1].status, "pending");

    // Pause & resume session
    const paused = await invoke(app.handler, { method: "POST", path: `/sessions/${sessionId}/pause`, token });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.data.status, "paused");

    const resumed = await invoke(app.handler, { method: "POST", path: `/sessions/${sessionId}/resume`, token });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.data.status, "active");

    // Complete stage 1 -> auto-advances stage 2 to in_progress
    const stage1Done = await invoke(app.handler, {
      method: "PATCH",
      path: `/sessions/${sessionId}/stages/${stage1Id}`,
      token,
      body: { status: "completed", actualDurationSec: 540, confirmedCues: ["soft_mashable_grains"] }
    });
    assert.equal(stage1Done.status, 200);
    assert.equal(stage1Done.body.data.timingDeltaSec, -60);

    const stagesAfter = await invoke(app.handler, { method: "GET", path: `/sessions/${sessionId}/stages`, token });
    assert.equal(stagesAfter.body.data.progressPct, 50);
    assert.equal(stagesAfter.body.data.stages[1].status, "in_progress");

    // 4. Media Upload + Download (local end-to-end binary upload!)
    const uploadReq = await invoke(app.handler, {
      method: "POST",
      path: "/media/upload-url",
      token,
      body: {
        mimeType: "image/jpeg",
        sizeBytes: 2048,
        fileName: "tadka-frame.jpg",
        sessionId,
        purpose: "evidence_frame"
      }
    });
    assert.equal(uploadReq.status, 201);
    const mediaId = uploadReq.body.data.media.mediaId;
    const uploadUrl = new URL(uploadReq.body.data.upload.url);
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

    const uploaded = await invoke(app.handler, {
      method: "PUT",
      path: uploadUrl.pathname,
      query: { token: uploadUrl.searchParams.get("token") },
      headers: { "content-type": "image/jpeg" },
      body: fakeJpeg
    });
    assert.equal(uploaded.status, 200);
    assert.equal(uploaded.body.data.status, "uploaded");

    const mediaMeta = await invoke(app.handler, { method: "GET", path: `/media/${mediaId}`, token });
    assert.equal(mediaMeta.status, 200);
    const dlUrl = new URL(mediaMeta.body.data.download.url);
    const downloaded = await invoke(app.handler, {
      method: "GET",
      path: dlUrl.pathname,
      query: { token: dlUrl.searchParams.get("token") }
    });
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.isBase64Encoded, true);
    assert.deepEqual(Buffer.from(downloaded.rawBody, "base64"), fakeJpeg);

    // 5. Evidence Frame attached to media & stage 2
    const frameRes = await invoke(app.handler, {
      method: "POST",
      path: `/sessions/${sessionId}/frames`,
      token,
      body: {
        mediaId,
        stageId: stage2Id,
        timestampSec: 650,
        caption: "Ghee tadka blooming nicely",
        visualCues: ["oil_separation", "mustard_splutter"]
      }
    });
    assert.equal(frameRes.status, 201);
    assert.equal(frameRes.body.data.cueEvaluation.stageCueCoveragePct, 100);
    const frameId = frameRes.body.data.frameId;

    const frameList = await invoke(app.handler, {
      method: "GET",
      path: `/sessions/${sessionId}/frames`,
      token,
      query: { stageId: stage2Id }
    });
    assert.equal(frameList.status, 200);
    assert.equal(frameList.body.data.count, 1);

    // Complete session -> automatically recomputes Cooking DNA
    const completed = await invoke(app.handler, {
      method: "POST",
      path: `/sessions/${sessionId}/complete`,
      token,
      body: {
        actualDurationSec: 700,
        ratings: { overall: 5, spice: 4, salt: 3, aroma: 5, richness: 4 },
        deviations: [{ ingredient: "red chili powder", direction: "more", reason: "Wanted extra kick" }]
      }
    });
    assert.equal(completed.status, 200);
    assert.equal(completed.body.data.cookingDnaUpdated, true);

    // 6. Dadi Dictionary: lookup curated + create & delete custom family term
    const lookup = await invoke(app.handler, {
      method: "GET",
      path: "/dadi-dictionary/lookup",
      query: { q: "tel chhodna" }
    });
    assert.equal(lookup.status, 200);
    assert.equal(lookup.body.data.bestMatch.termId, "dadi_tel_chhodna");

    const customTerm = await invoke(app.handler, {
      method: "POST",
      path: "/dadi-dictionary",
      token,
      body: {
        term: "Nani ka tadka bowl",
        aliases: ["tadka katori"],
        category: "technique",
        meaning: "Warming a tiny brass bowl directly on flame for finishing ghee tadka",
        dadiTip: "Hold with pakkad and cover immediately after pouring."
      }
    });
    assert.equal(customTerm.status, 201);
    const customTermId = customTerm.body.data.termId;

    // 7 & 8. Cooking DNA calibration + Gesture-to-Quantity Intelligence
    const dnaCal = await invoke(app.handler, {
      method: "POST",
      path: "/cooking-dna/calibration",
      token,
      body: { gesture: "chutki", measuredGrams: 1.2, expectedGrams: 0.8 }
    });
    assert.equal(dnaCal.status, 200);
    assert.equal(dnaCal.body.data.gestureCalibrations.chutki, 1.5);

    const gestureRes = await invoke(app.handler, {
      method: "POST",
      path: "/intelligence/gesture-to-quantity",
      token,
      body: { gesture: "chutki", ingredient: "namak", count: 2 }
    });
    assert.equal(gestureRes.status, 200);
    assert.equal(gestureRes.body.data.input.handSize, "small"); // pulled from profile!
    assert.equal(gestureRes.body.data.input.personalMultiplier, 1.5); // pulled from Cooking DNA!

    // 9. Personal Cooking Twin: summary, adapt, predict
    const twinSummary = await invoke(app.handler, { method: "GET", path: "/cooking-twin/summary", token });
    assert.equal(twinSummary.status, 200);
    assert.equal(twinSummary.body.data.completedSessions, 1);

    const twinAdapt = await invoke(app.handler, {
      method: "POST",
      path: "/cooking-twin/adapt",
      token,
      body: { recipeId, servings: 4 }
    });
    assert.equal(twinAdapt.status, 200);
    assert.ok(twinAdapt.body.data.adaptations.length >= 1);

    const twinPredict = await invoke(app.handler, {
      method: "POST",
      path: "/cooking-twin/predict",
      token,
      body: { recipeId }
    });
    assert.equal(twinPredict.status, 200);
    assert.ok(twinPredict.body.data.predictedSuccessProbability > 0);

    // 10. Recipe Rescue: diagnose -> history -> feedback -> DNA rescueSuccessRate updated
    const rescueDiag = await invoke(app.handler, {
      method: "POST",
      path: "/rescue/diagnose",
      token,
      body: {
        problem: "too_salty",
        dishType: "dal",
        sessionId,
        pantryItems: ["atta", "lemon"]
      }
    });
    assert.equal(rescueDiag.status, 201);
    const rescueId = rescueDiag.body.data.rescueId;
    assert.equal(rescueDiag.body.data.recommendedFixes[0].id, "atta_dough_balls");

    const fb = await invoke(app.handler, {
      method: "POST",
      path: `/rescue/${rescueId}/feedback`,
      token,
      body: { worked: true, appliedFixId: "atta_dough_balls", feedbackNotes: "Saved dinner!" }
    });
    assert.equal(fb.status, 200);
    assert.equal(fb.body.data.worked, true);

    const dnaFinal = await invoke(app.handler, { method: "GET", path: "/cooking-dna", token });
    assert.equal(dnaFinal.body.data.tendencies.rescueSuccessRate, 100);

    // Cleanup deletions work cleanly
    assert.equal((await invoke(app.handler, { method: "DELETE", path: `/sessions/${sessionId}/frames/${frameId}`, token })).status, 200);
    assert.equal((await invoke(app.handler, { method: "DELETE", path: `/media/${mediaId}`, token })).status, 200);
    assert.equal((await invoke(app.handler, { method: "DELETE", path: `/dadi-dictionary/${customTermId}`, token })).status, 200);
    assert.equal((await invoke(app.handler, { method: "DELETE", path: `/sessions/${sessionId}`, token })).status, 200);
    assert.equal((await invoke(app.handler, { method: "DELETE", path: `/recipes/${recipeId}`, token })).status, 200);
  } finally {
    cleanup();
  }
});

test("HTTP server & index.mjs: entry point preserves contract and local HTTP adapter handles JSON & binary", async () => {
  // Verify root index.mjs export directly
  const indexRes = await rootLambdaHandler({
    version: "2.0",
    rawPath: "/",
    requestContext: { http: { method: "GET", path: "/", sourceIp: "127.0.0.1" } }
  });
  assert.equal(indexRes.statusCode, 200);
  assert.deepEqual(JSON.parse(indexRes.body), {
    success: true,
    message: "Andaaz Se API is running!",
    project: "Andaaz Se",
    version: "1.0.0"
  });

  // Verify local HTTP adapter in-process (JSON + binary upload without needing a TCP port)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-http-test-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "http-server-test-secret-at-least-32-characters!"
  });
  const { handleNodeHttp } = createLocalServer({ config });

  async function mockHttp({ method = "GET", url = "/", headers = {}, body = null }) {
    const req = Readable.from(body ? [Buffer.isBuffer(body) ? body : Buffer.from(body)] : []);
    req.method = method;
    req.url = url;
    req.headers = { host: "127.0.0.1:3000", ...headers };
    req.socket = { remoteAddress: "127.0.0.1" };

    const out = { statusCode: 200, headers: {}, chunks: [] };
    const res = {
      writeHead(code, hdrs) {
        out.statusCode = code;
        out.headers = hdrs || {};
      },
      end(chunk) {
        if (chunk) out.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
    };
    await handleNodeHttp(req, res);
    out.buffer = Buffer.concat(out.chunks);
    return out;
  }

  try {
    const rootOut = await mockHttp({ url: "/" });
    assert.equal(rootOut.statusCode, 200);
    assert.equal(JSON.parse(rootOut.buffer.toString("utf8")).message, "Andaaz Se API is running!");

    const gesturesOut = await mockHttp({ url: "/intelligence/gestures" });
    assert.equal(gesturesOut.statusCode, 200);
    assert.ok(JSON.parse(gesturesOut.buffer.toString("utf8")).data.gestures.length >= 10);

    const corsOut = await mockHttp({ method: "OPTIONS", url: "/recipes" });
    assert.equal(corsOut.statusCode, 204);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("API: stage state machine conflicts, session conflicts, and S3 presigned URL mode", async () => {
  const { app, cleanup } = makeTestApp();
  try {
    const reg = await invoke(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: { email: "state@test.com", password: "Password123!", name: "StateTester" }
    });
    const token = reg.body.data.tokens.accessToken;

    const ses = await invoke(app.handler, {
      method: "POST",
      path: "/sessions",
      token,
      body: { title: "Freestyle Aloo Gobhi", dishType: "dry_sabzi" }
    });
    const sessionId = ses.body.data.sessionId;
    const stage2Id = ses.body.data.stages[1].stageId;

    // Invalid transition: pending -> completed directly must fail with 409
    const badStage = await invoke(app.handler, {
      method: "PATCH",
      path: `/sessions/${sessionId}/stages/${stage2Id}`,
      token,
      body: { status: "completed" }
    });
    assert.equal(badStage.status, 409);

    // Double pause fails with 409
    assert.equal((await invoke(app.handler, { method: "POST", path: `/sessions/${sessionId}/pause`, token })).status, 200);
    assert.equal((await invoke(app.handler, { method: "POST", path: `/sessions/${sessionId}/pause`, token })).status, 409);

    // Complete then complete again fails with 409
    assert.equal((await invoke(app.handler, { method: "POST", path: `/sessions/${sessionId}/complete`, token, body: {} })).status, 200);
    assert.equal((await invoke(app.handler, { method: "POST", path: `/sessions/${sessionId}/complete`, token, body: {} })).status, 409);
  } finally {
    cleanup();
  }

  // Verify S3 presigned URL mode (STORAGE_BACKEND=dynamodb + AWS creds, backed by in-memory store so zero AWS calls!)
  const s3Config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "dynamodb",
    AWS_REGION: "us-east-1",
    S3_BUCKET: "andaazse7319",
    DYNAMODB_TABLE: "AndaazSeData",
    AWS_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
    AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    JWT_SECRET: "s3-presign-mode-test-secret-32-chars-minimum!"
  });
  const s3App = createApp({ config: s3Config, store: createLocalStore() });
  const u = await invoke(s3App.handler, {
    method: "POST",
    path: "/auth/register",
    body: { email: "s3@test.com", password: "Password123!", name: "S3Tester" }
  });
  const upload = await invoke(s3App.handler, {
    method: "POST",
    path: "/media/upload-url",
    token: u.body.data.tokens.accessToken,
    body: { mimeType: "video/mp4", sizeBytes: 5000000, purpose: "cooking_video" }
  });
  assert.equal(upload.status, 201);
  assert.equal(upload.body.data.upload.storageProvider, "s3");
  assert.ok(upload.body.data.upload.url.startsWith("https://andaazse7319.s3.us-east-1.amazonaws.com/users/"));
  assert.ok(upload.body.data.upload.url.includes("X-Amz-Signature="));
});

test("API: Mission 2 upgrades — Evidence Timeline, media prepare-image/video, recipe scale & ingredient filter, and cross-cook Cooking Twin comparison", async () => {
  const { app, cleanup } = makeTestApp();
  try {
    // Register Dadi (reference cook) and Learner
    const dadiReg = await invoke(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: { email: "dadi@andaazse.in", password: "DadiPassword123!", name: "Dadi" }
    });
    const learnerReg = await invoke(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: { email: "learner@andaazse.in", password: "LearnerPassword123!", name: "Aarav" }
    });
    const dadiToken = dadiReg.body.data.tokens.accessToken;
    const learnerToken = learnerReg.body.data.tokens.accessToken;

    // Create public recipe with familyMeasurement
    const rcp = await invoke(app.handler, {
      method: "POST",
      path: "/recipes",
      token: dadiToken,
      body: {
        title: "Dadi Rajma Chawal",
        cuisine: "Punjabi",
        dishType: "curry",
        servings: 2,
        visibility: "public",
        lineage: "Dadi's Amritsar kitchen",
        ingredients: [
          { name: "Rajma", quantity: 150, unit: "g", familyMeasurement: "1 steel katori heaped" },
          { name: "Kasuri Methi", quantity: null, familyMeasurement: "1 hatheli crushed" }
        ],
        stages: [
          { name: "Onion-Tomato Bhunna", instruction: "Slow roast till oil separates", expectedDurationSec: 420, heatLevel: "low", sensoryCues: ["oil_separation", "golden_brown"] },
          { name: "Slow Simmer", instruction: "Simmer gently until creamy", expectedDurationSec: 600, heatLevel: "sim", sensoryCues: ["thickened_glossy"] }
        ]
      }
    });
    assert.equal(rcp.status, 201);
    const recipeId = rcp.body.data.recipeId;

    // Test POST /recipes/:id/scale & ?ingredient= filter
    const scaled = await invoke(app.handler, {
      method: "POST",
      path: `/recipes/${recipeId}/scale`,
      token: learnerToken,
      body: { servings: 6 }
    });
    assert.equal(scaled.status, 200);
    assert.equal(scaled.body.data.ingredients[0].quantity, 450);
    assert.ok(scaled.body.data.ingredients[0].scaledNote.includes("1 steel katori heaped"));

    const byIng = await invoke(app.handler, {
      method: "GET",
      path: "/recipes",
      token: dadiToken,
      query: { scope: "mine", ingredient: "methi" }
    });
    assert.equal(byIng.status, 200);
    assert.equal(byIng.body.data.total, 1);

    // Dadi runs a gold-standard session, uploads image & video via dedicated endpoints, captures evidence frame, completes
    const dadiSes = await invoke(app.handler, {
      method: "POST",
      path: "/sessions",
      token: dadiToken,
      body: { recipeId }
    });
    const dadiSessionId = dadiSes.body.data.sessionId;
    const dStage1 = dadiSes.body.data.stages[0].stageId;
    const dStage2 = dadiSes.body.data.stages[1].stageId;

    // Dedicated prepare-image & prepare-video + mismatch validation
    const imgPrep = await invoke(app.handler, {
      method: "POST",
      path: "/media/prepare-image",
      token: dadiToken,
      body: { mimeType: "image/webp", sizeBytes: 4096, sessionId: dadiSessionId, purpose: "evidence_frame" }
    });
    assert.equal(imgPrep.status, 201);

    const vidPrep = await invoke(app.handler, {
      method: "POST",
      path: "/media/prepare-video",
      token: dadiToken,
      body: { mimeType: "video/mp4", sizeBytes: 102400, sessionId: dadiSessionId, purpose: "cooking_video" }
    });
    assert.equal(vidPrep.status, 201);

    const wrongPrep = await invoke(app.handler, {
      method: "POST",
      path: "/media/prepare-video",
      token: dadiToken,
      body: { mimeType: "image/jpeg", sizeBytes: 2048 }
    });
    assert.equal(wrongPrep.status, 400);

    // Add a pending stage and delete it cleanly
    const extraStage = await invoke(app.handler, {
      method: "POST",
      path: `/sessions/${dadiSessionId}/stages`,
      token: dadiToken,
      body: { name: "Optional Garnish", instruction: "Top with butter" }
    });
    assert.equal(extraStage.status, 201);
    assert.equal(
      (await invoke(app.handler, { method: "DELETE", path: `/sessions/${dadiSessionId}/stages/${extraStage.body.data.stageId}`, token: dadiToken })).status,
      200
    );

    await invoke(app.handler, {
      method: "POST",
      path: `/sessions/${dadiSessionId}/frames`,
      token: dadiToken,
      body: { mediaId: imgPrep.body.data.media.mediaId, stageId: dStage1, timestampSec: 390, caption: "Tel chhodna achieved", visualCues: ["oil_separation", "golden_brown"] }
    });
    await invoke(app.handler, {
      method: "PATCH",
      path: `/sessions/${dadiSessionId}/stages/${dStage1}`,
      token: dadiToken,
      body: { status: "completed", actualDurationSec: 420, confirmedCues: ["oil_separation", "golden_brown"] }
    });
    await invoke(app.handler, {
      method: "PATCH",
      path: `/sessions/${dadiSessionId}/stages/${dStage2}`,
      token: dadiToken,
      body: { status: "completed", actualDurationSec: 600, confirmedCues: ["thickened_glossy"] }
    });
    await invoke(app.handler, {
      method: "POST",
      path: `/sessions/${dadiSessionId}/complete`,
      token: dadiToken,
      body: { actualDurationSec: 1020, ratings: { overall: 5, spice: 3, salt: 3, aroma: 5 } }
    });

    // Completed session rejects further stage edits (409)
    const editAfterDone = await invoke(app.handler, {
      method: "POST",
      path: `/sessions/${dadiSessionId}/stages`,
      token: dadiToken,
      body: { name: "Too Late", instruction: "Cannot add after complete" }
    });
    assert.equal(editAfterDone.status, 409);

    // Unified Evidence Timeline
    const timeline = await invoke(app.handler, {
      method: "GET",
      path: `/sessions/${dadiSessionId}/timeline`,
      token: dadiToken
    });
    assert.equal(timeline.status, 200);
    assert.equal(timeline.body.data.stats.totalFrames, 1);
    assert.ok(timeline.body.data.events.some((e) => e.type === "evidence_frame"));
    assert.ok(timeline.body.data.events.some((e) => e.type === "session_completed"));

    // Dadi publishes public Reference Pattern
    const patternRes = await invoke(app.handler, {
      method: "POST",
      path: "/cooking-twin/reference-patterns",
      token: dadiToken,
      body: { sessionId: dadiSessionId, cookLabel: "Dadi", visibility: "public", notes: "Low-flame patient bhunna" }
    });
    assert.equal(patternRes.status, 201);
    const patternId = patternRes.body.data.patternId;

    // Learner cooks the same recipe faster on high heat & misses oil_separation
    const lSes = await invoke(app.handler, {
      method: "POST",
      path: "/sessions",
      token: learnerToken,
      body: { recipeId }
    });
    const learnerSessionId = lSes.body.data.sessionId;
    const lStage1 = lSes.body.data.stages[0].stageId;
    await invoke(app.handler, {
      method: "PATCH",
      path: `/sessions/${learnerSessionId}/stages/${lStage1}`,
      token: learnerToken,
      body: { status: "completed", heatLevel: "high", actualDurationSec: 210, confirmedCues: ["golden_brown"] }
    });

    // Learner compares progress against Dadi's Reference Pattern
    const compareRes = await invoke(app.handler, {
      method: "POST",
      path: "/cooking-twin/compare",
      token: learnerToken,
      body: { sessionId: learnerSessionId, referencePatternId: patternId }
    });
    assert.equal(compareRes.status, 200);
    assert.equal(compareRes.body.data.aiModelUsed, false);
    assert.equal(compareRes.body.data.referenceCookLabel, "Dadi");
    assert.equal(compareRes.body.data.stageComparisons[0].pacingVerdict, "too_fast");
    assert.deepEqual(compareRes.body.data.stageComparisons[0].missingCues, ["oil_separation"]);
    assert.ok(compareRes.body.data.nextGuidance.length >= 1);

    // Learner can list public patterns but cannot delete Dadi's pattern
    const listPat = await invoke(app.handler, { method: "GET", path: "/cooking-twin/reference-patterns", token: learnerToken });
    assert.equal(listPat.status, 200);
    assert.equal(listPat.body.data.total, 1);
    assert.equal(
      (await invoke(app.handler, { method: "DELETE", path: `/cooking-twin/reference-patterns/${patternId}`, token: learnerToken })).status,
      403
    );
    assert.equal(
      (await invoke(app.handler, { method: "DELETE", path: `/cooking-twin/reference-patterns/${patternId}`, token: dadiToken })).status,
      200
    );
  } finally {
    cleanup();
  }
});
