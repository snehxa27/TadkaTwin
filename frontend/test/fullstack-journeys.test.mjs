import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

import { createApp } from "../../src/app.mjs";
import { loadConfig } from "../../src/config.mjs";
import { signJwt } from "../../src/lib/auth.mjs";
import { createLocalStore } from "../../src/db/localStore.mjs";
import { createAppStore } from "../src/state/store.mjs";
import { createApiClient, ApiError } from "../src/api/client.mjs";
import { renderCookingTwinView } from "../src/views/twin.mjs";
import { renderEvidenceTimelineView } from "../src/views/sessions.mjs";
import { renderRescueView } from "../src/views/rescue.mjs";
import { renderRecipeDetailView } from "../src/views/recipes.mjs";

const TEST_JWT_SECRET = "fullstack-mission7-test-secret-32-chars-minimum!";

function createBridgeFetch(backendHandler) {
  return async (rawUrl, init = {}) => {
    const url = new URL(rawUrl);
    const queryStringParameters = {};
    for (const [k, v] of url.searchParams.entries()) queryStringParameters[k] = v;

    let body = init.body ?? null;
    let isBase64Encoded = false;
    if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
      body = Buffer.from(body).toString("base64");
      isBase64Encoded = true;
    }

    const res = await backendHandler({
      version: "2.0",
      rawPath: url.pathname,
      rawQueryString: url.search.slice(1),
      queryStringParameters,
      headers: { host: url.host, ...(init.headers || {}) },
      requestContext: { http: { method: init.method || "GET", path: url.pathname, sourceIp: "127.0.0.1" } },
      body,
      isBase64Encoded
    });

    const hdrs = new Map(Object.entries(res.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    return {
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      headers: { get: (k) => hdrs.get(k.toLowerCase()) || null },
      text: async () => (res.isBase64Encoded ? Buffer.from(res.body, "base64").toString("utf8") : res.body || ""),
      json: async () => JSON.parse(res.body || "{}")
    };
  };
}

function makeMockDom() {
  return { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
}

function setupFullStack() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-m7-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: path.join(tmpDir, "db.json"),
    LOCAL_STORAGE_DIR: path.join(tmpDir, "media"),
    JWT_SECRET: TEST_JWT_SECRET,
    RATE_LIMIT_MAX_REQUESTS: "500"
  });
  const backend = createApp({ config });
  const fetchImpl = createBridgeFetch(backend.handler);

  const makeClient = () => {
    const store = createAppStore();
    store.setBackendConfig({ mode: "local", localBaseUrl: "http://127.0.0.1:3000" });
    const api = createApiClient({ store, fetchImpl });
    return { store, api };
  };

  return { backend, makeClient, cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }) };
}

test("Journey A: Register -> Login -> Onboarding -> Create Recipe -> View -> Edit -> Delete", async () => {
  const { makeClient, cleanup } = setupFullStack();
  try {
    const { store, api } = makeClient();

    // Register & Login
    const reg = await api.register({ name: "Meera", email: "meera@pune.in", password: "Password123!", handSize: "small" });
    assert.ok(reg.tokens.accessToken);
    const login = await api.login({ email: "meera@pune.in", password: "Password123!" });
    store.setSession(login);

    // Onboarding update (profile + DNA seed)
    const updatedMe = await api.updateMe({ kitchenRegion: "Pune, Maharashtra", handSize: "small" });
    assert.equal(updatedMe.kitchenRegion, "Pune, Maharashtra");
    await api.updateDna({ spiceTolerance: 70, aromaFocus: 85 });

    // Create Recipe
    const created = await api.createRecipe({
      title: "Meera's Kanda Poha",
      description: "Light breakfast poha with roasted peanuts",
      cuisine: "Maharashtrian",
      dishType: "snack",
      servings: 2,
      visibility: "public",
      lineage: "Pune family kitchen",
      ingredients: [
        { name: "Thick Poha", quantity: 100, unit: "g", familyMeasurement: "2 heaped steel vati" },
        { name: "Shengdane", quantity: 30, unit: "g", andaazUnit: "1 mutthi" }
      ],
      stages: [
        { name: "Fodni", instruction: "Crackle rai, hing, curry leaves", expectedDurationSec: 180, heatLevel: "medium", sensoryCues: ["mustard_splutter"] }
      ]
    });
    assert.ok(created.recipeId);

    // View Recipe via real live-mode Recipe Detail screen renderer
    const detailContainer = makeMockDom();
    await renderRecipeDetailView({ container: detailContainer, store, api, params: { recipeId: created.recipeId }, navigate: () => {} });
    assert.ok(detailContainer.innerHTML.includes("Meera&#39;s Kanda Poha"));
    assert.ok(detailContainer.innerHTML.includes("2 heaped steel vati"));

    // Edit Recipe
    const edited = await api.updateRecipe(created.recipeId, {
      title: "Meera's Classic Pune Kanda Poha",
      servings: 4
    });
    assert.equal(edited.title, "Meera's Classic Pune Kanda Poha");
    assert.equal(edited.servings, 4);

    // Delete Recipe -> verify 404 afterward
    const deleted = await api.deleteRecipe(created.recipeId);
    assert.equal(deleted.deleted, true);
    await assert.rejects(() => api.getRecipe(created.recipeId), (err) => err instanceof ApiError && err.status === 404);
  } finally {
    cleanup();
  }
});

test("Journey B: Select Recipe -> Start Session -> Track Stages -> Upload Media -> Add Evidence -> View Timeline -> Complete", async () => {
  const { makeClient, cleanup } = setupFullStack();
  try {
    const { store, api } = makeClient();
    const reg = await api.register({ name: "Sunita Aaji", email: "journeyb@pune.in", password: "Password123!" });
    store.setSession(reg);

    const rcp = await api.createRecipe({
      title: "Zanzanit Pithla",
      cuisine: "Maharashtrian",
      dishType: "curry",
      servings: 2,
      visibility: "public",
      ingredients: [{ name: "Besan", quantity: 80, unit: "g", familyMeasurement: "1 level vati" }],
      stages: [
        { name: "Garlic Fodni", instruction: "Splutter rai & hing", expectedDurationSec: 180, heatLevel: "low", sensoryCues: ["mustard_splutter"] },
        { name: "Simmer Besan", instruction: "Simmer covered on sim", expectedDurationSec: 480, heatLevel: "sim", sensoryCues: ["kaccha_pan_nikalna", "oil_separation"] }
      ]
    });

    // Start Session & add/remove custom stage
    const ses = await api.startSession({ recipeId: rcp.recipeId });
    const extra = await api.addStage(ses.sessionId, { name: "Garnish", instruction: "Top with dhaniya", heatLevel: "off" });
    await api.deleteStage(ses.sessionId, extra.stageId);

    // Local media upload flow (prepare -> binary PUT -> confirm -> retrieve metadata + signed download URL)
    const prep = await api.prepareImage({ mimeType: "image/jpeg", sizeBytes: 12, fileName: "pithla-stage2.jpg", sessionId: ses.sessionId, purpose: "evidence_frame" });
    assert.equal(prep.upload.storageProvider, "local");
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
    await api.uploadBinaryToSignedUrl(prep.upload, jpegBytes, "image/jpeg");
    const confirmed = await api.confirmMedia(prep.media.mediaId, { width: 1280, height: 720 });
    assert.equal(confirmed.status, "uploaded");

    const mediaInfo = await api.getMedia(prep.media.mediaId);
    assert.ok(mediaInfo.download.url.includes("/media/local-download/"));

    // Track stages, attach evidence frame + multimodal observation
    const st1 = ses.stages[0].stageId;
    const st2 = ses.stages[1].stageId;
    await api.updateStage(ses.sessionId, st1, { status: "completed", actualDurationSec: 180, confirmedCues: ["mustard_splutter"] });
    await api.addFrame(ses.sessionId, { mediaId: prep.media.mediaId, stageId: st2, timestampSec: 450, caption: "Oil gleaming at edge", visualCues: ["oil_separation"] });
    await api.addObservation(ses.sessionId, { modality: "speech_transcript", provenanceClass: "user_entered", source: "manual_entry", stageId: st2, timestampSec: 460, payload: { text: "Raw besan aroma is gone on sim" } });
    await api.updateStage(ses.sessionId, st2, { status: "completed", actualDurationSec: 490, confirmedCues: ["kaccha_pan_nikalna", "oil_separation"] });

    // Complete session & render live Evidence Timeline view
    const done = await api.completeSession(ses.sessionId, { actualDurationSec: 670, ratings: { overall: 5, spice: 4, aroma: 5 } });
    assert.equal(done.cookingDnaUpdated, true);

    const tlContainer = makeMockDom();
    await renderEvidenceTimelineView({ container: tlContainer, store, api, params: { sessionId: ses.sessionId } });
    assert.ok(tlContainer.innerHTML.includes("Oil gleaming at edge"));
    assert.ok(tlContainer.innerHTML.includes("Raw besan aroma is gone on sim"));
    assert.ok(tlContainer.innerHTML.includes("Observed Fact") || tlContainer.innerHTML.includes("User Entered"));
  } finally {
    cleanup();
  }
});

test("Journey C: Cooking DNA -> Save Reference Pattern -> Second Cook Session -> Cross-Cook Compare -> Display Guidance", async () => {
  const { makeClient, cleanup } = setupFullStack();
  try {
    const aaji = makeClient();
    const rohan = makeClient();

    // Aaji registers, calibrates Cooking DNA, cooks Pithla, saves public & private Reference Patterns
    const aajiReg = await aaji.api.register({ name: "Sunita Aaji", email: "aaji.c@pune.in", password: "Password123!", handSize: "small" });
    aaji.store.setSession(aajiReg);
    await aaji.api.updateDna({ spiceTolerance: 75, aromaFocus: 90 });
    await aaji.api.calibrateGesture({ gesture: "mutthi", multiplier: 0.9 });

    const rcp = await aaji.api.createRecipe({
      title: "Aaji's Signature Pithla",
      cuisine: "Maharashtrian",
      dishType: "curry",
      servings: 2,
      visibility: "public",
      ingredients: [{ name: "Besan", quantity: 80, unit: "g", familyMeasurement: "1 steel vati" }],
      stages: [
        { name: "Fodni", instruction: "Splutter rai & hing", expectedDurationSec: 180, heatLevel: "low", sensoryCues: ["mustard_splutter"] },
        { name: "Simmer", instruction: "Slow sim till glossy", expectedDurationSec: 480, heatLevel: "sim", sensoryCues: ["kaccha_pan_nikalna", "oil_separation"] }
      ]
    });

    const aSes = await aaji.api.startSession({ recipeId: rcp.recipeId });
    await aaji.api.updateStage(aSes.sessionId, aSes.stages[0].stageId, { status: "completed", actualDurationSec: 180, confirmedCues: ["mustard_splutter"] });
    await aaji.api.updateStage(aSes.sessionId, aSes.stages[1].stageId, { status: "completed", actualDurationSec: 490, confirmedCues: ["kaccha_pan_nikalna", "oil_separation"] });
    await aaji.api.completeSession(aSes.sessionId, { actualDurationSec: 670, ratings: { overall: 5, spice: 4 } });

    const pubPattern = await aaji.api.createReferencePattern({ sessionId: aSes.sessionId, cookLabel: "Sunita Aaji", title: "Aaji's Gold-Standard Pithla", visibility: "public" });
    const privPattern = await aaji.api.createReferencePattern({ sessionId: aSes.sessionId, cookLabel: "Sunita Aaji", title: "Private Note", visibility: "private" });

    // Rohan registers, cannot read Aaji's private pattern (403), cooks Pithla faster on high heat, compares against public pattern
    const rohanReg = await rohan.api.register({ name: "Rohan", email: "rohan.c@mumbai.in", password: "Password123!", handSize: "large" });
    rohan.store.setSession(rohanReg);

    await assert.rejects(() => rohan.api.getReferencePattern(privPattern.patternId), (err) => err instanceof ApiError && err.status === 403);

    const rSes = await rohan.api.startSession({ recipeId: rcp.recipeId });
    await rohan.api.updateStage(rSes.sessionId, rSes.stages[0].stageId, { status: "completed", heatLevel: "medium", actualDurationSec: 170, confirmedCues: ["mustard_splutter"] });
    await rohan.api.updateStage(rSes.sessionId, rSes.stages[1].stageId, { status: "completed", heatLevel: "high", actualDurationSec: 220, confirmedCues: [] });

    const cmp = await rohan.api.compareTwin({ sessionId: rSes.sessionId, referencePatternId: pubPattern.patternId });
    assert.equal(cmp.referenceCookLabel, "Sunita Aaji");
    assert.equal(cmp.stageComparisons[1].pacingVerdict, "too_fast");
    assert.deepEqual(cmp.stageComparisons[1].missingCues, ["kaccha_pan_nikalna", "oil_separation"]);
    assert.ok(cmp.actionableNextSteps.length >= 1);

    // Verify flagship Personal Cooking Twin UI renders in live mode with Rohan's session & Aaji's pattern
    const twinContainer = makeMockDom();
    await renderCookingTwinView({ container: twinContainer, store: rohan.store, api: rohan.api });
    assert.ok(twinContainer.innerHTML.includes("Aaji&#39;s Gold-Standard Pithla"));
    assert.ok(twinContainer.innerHTML.includes("Compare Session Against Reference Pattern"));
  } finally {
    cleanup();
  }
});

test("Journey D: Dadi Dictionary -> Gesture Estimation -> Recipe Rescue -> Feedback", async () => {
  const { makeClient, cleanup } = setupFullStack();
  try {
    const { store, api } = makeClient();
    const reg = await api.register({ name: "Kavita", email: "kavita.d@pune.in", password: "Password123!" });
    store.setSession(reg);

    // 1. Dadi Dictionary search + custom term create & delete
    const fodni = await api.lookupDadiTerm("fodni");
    assert.equal(fodni.bestMatch.termId, "dadi_tadka");
    const custom = await api.createDadiTerm({
      term: "Pithla Ghota",
      category: "technique",
      meaning: "Whisking besan smoothly in warm spiced water without lumps"
    });
    assert.equal((await api.deleteDadiTerm(custom.termId)).deleted, true);

    // 2. Gesture catalog (cached) + Gesture-to-Quantity estimation
    const cat1 = await api.listGestures();
    const cat2 = await api.listGestures();
    assert.equal(cat1, cat2); // verifies client-side catalog cache hit!
    assert.equal(cat1.gestures.length, 12);

    const est = await api.estimateGesture({
      gesture: "mutthi",
      ingredient: "poha",
      count: 2,
      utensil: "small_steel_vati",
      inputSource: "manual_entry"
    });
    assert.equal(est.visuallyDetected, false);
    assert.equal(est.unit, "g");
    assert.ok(est.uncertaintyRange.min < est.estimatedQuantity);

    // 3. Recipe Rescue diagnose + feedback + screen render
    const rescue = await api.diagnoseRescue({ problem: "too_thick", dishType: "curry", pantryItems: ["ghee", "lemon"] });
    assert.equal(rescue.recommendedFixes[0].id, "hot_water_splash");
    assert.ok(rescue.recommendedFixes[0].whyItHelps.length > 10);
    assert.ok(rescue.recommendedFixes[0].limitations.length > 5);

    const fb = await api.submitRescueFeedback(rescue.rescueId, { worked: true });
    assert.equal(fb.worked, true);

    const rescueContainer = makeMockDom();
    await renderRescueView({ container: rescueContainer, store, api });
    assert.ok(rescueContainer.innerHTML.includes("too_thick"));
  } finally {
    cleanup();
  }
});

test("Auth & S3 Presigned Mode: automatic JWT refresh on 401, expired refresh logout, and S3 SigV4 media flow", async () => {
  const { makeClient, cleanup } = setupFullStack();
  try {
    const { store, api } = makeClient();
    const reg = await api.register({ name: "RefreshUser", email: "refresh@pune.in", password: "Password123!" });
    store.setSession(reg);

    // Inject expired accessToken while keeping valid refreshToken -> api.getMe() must auto-refresh seamlessly!
    const expiredAccess = signJwt({ sub: reg.user.userId, email: reg.user.email, name: reg.user.name, type: "access" }, TEST_JWT_SECRET, -10);
    store.setSession({ user: reg.user, tokens: { accessToken: expiredAccess, refreshToken: reg.tokens.refreshToken } });

    const me = await api.getMe();
    assert.equal(me.email, "refresh@pune.in");
    assert.notEqual(store.getState().accessToken, expiredAccess);

    // Inject expired accessToken AND expired refreshToken -> must reject 401 AND log user out cleanly!
    const expiredRefresh = signJwt({ sub: reg.user.userId, type: "refresh" }, TEST_JWT_SECRET, -10);
    store.setSession({ user: reg.user, tokens: { accessToken: expiredAccess, refreshToken: expiredRefresh } });
    await assert.rejects(() => api.getMe(), (err) => err instanceof ApiError && err.status === 401);
    assert.equal(store.isAuthenticated(), false);
  } finally {
    cleanup();
  }

  // Verify S3 presigned URL preparation through frontend API client (without claiming live AWS upload!)
  const s3Cfg = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "dynamodb",
    AWS_REGION: "us-east-1",
    S3_BUCKET: "andaazse7319",
    DYNAMODB_TABLE: "AndaazSeData",
    AWS_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
    AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    JWT_SECRET: TEST_JWT_SECRET
  });
  const s3Backend = createApp({ config: s3Cfg, store: createLocalStore() });
  const s3Store = createAppStore();
  s3Store.setBackendConfig({ mode: "aws", awsBaseUrl: "https://api.andaazse.test" });
  const s3Api = createApiClient({ store: s3Store, fetchImpl: createBridgeFetch(s3Backend.handler) });

  const u = await s3Api.register({ name: "S3User", email: "s3fe@test.in", password: "Password123!" });
  s3Store.setSession(u);
  const prep = await s3Api.prepareVideo({ mimeType: "video/mp4", sizeBytes: 2048000, purpose: "cooking_video" });
  assert.equal(prep.upload.storageProvider, "s3");
  assert.ok(prep.upload.url.startsWith("https://andaazse7319.s3.us-east-1.amazonaws.com/users/"));
});

test("Dual-server full-stack runner (scripts/dev-fullstack.mjs) boots both :3000 & :5173 and shuts down cleanly", async () => {
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["scripts/dev-fullstack.mjs"], {
      env: { ...process.env, PORT: "3460", FRONTEND_PORT: "5180", LOCAL_DATA_FILE: "memory" }
    });
    let out = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`dev-fullstack timeout: ${out}`));
    }, 5000);

    child.stdout.on("data", (d) => {
      out += d.toString();
      if (out.includes("http://127.0.0.1:3460") && out.includes("http://127.0.0.1:5180")) {
        child.kill("SIGTERM");
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  assert.equal(exitCode, 0);
});
