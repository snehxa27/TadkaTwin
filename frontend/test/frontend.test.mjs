import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

import { createApp } from "../../src/app.mjs";
import { loadConfig } from "../../src/config.mjs";
import { createAppStore } from "../src/state/store.mjs";
import { createApiClient, ApiError } from "../src/api/client.mjs";
import { FRONTEND_ROUTES, PRIMARY_NAV_SECTIONS, createRouteLifecycle, matchRoute, renderProfileMenuHtml } from "../src/main.mjs";
import { DEFAULT_AWS_API_URL, normalizeBaseUrl } from "../src/config.mjs";
import { classifyHealthResponse } from "../src/views/settings.mjs";
import { esc, provenanceBadge, statusBadge } from "../src/ui/dom.mjs";
import { formatFileSize, renderMediaView, resolveMediaMimeType, validateSelectedMediaFile } from "../src/views/media.mjs";
import { recipeProvenanceBadge } from "../src/views/recipes.mjs";
import { createFrontendServer } from "../server.mjs";

// Bridges frontend fetch() calls directly into the real Andaaz Se backend Lambda handler
// so full frontend-to-backend API integration runs cleanly without requiring loopback TCP sockets.
function createBackendFetchAdapter(backendHandler) {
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

test("frontend navigation: matches all 17+ screens and enforces private route flags", () => {
  assert.ok(FRONTEND_ROUTES.length >= 19);

  assert.equal(matchRoute("#/").route.name, "landing");
  assert.equal(matchRoute("#/auth").route.name, "auth");
  assert.equal(matchRoute("#/onboarding").route.auth, true);
  assert.equal(matchRoute("#/home").route.auth, true);
  assert.equal(matchRoute("#/recipes").route.name, "recipes");
  assert.equal(matchRoute("#/recipes/new").route.name, "recipes-new");
  assert.deepEqual(matchRoute("#/recipes/rcp_123").params, { recipeId: "rcp_123" });
  assert.deepEqual(matchRoute("#/recipes/rcp_123/edit").params, { recipeId: "rcp_123" });
  assert.deepEqual(matchRoute("#/sessions/ses_9/stages").params, { sessionId: "ses_9" });
  assert.deepEqual(matchRoute("#/sessions/ses_9/timeline").params, { sessionId: "ses_9" });
  assert.equal(matchRoute("#/media").route.auth, true);
  assert.equal(matchRoute("#/twin").route.auth, false);
  assert.equal(matchRoute("#/cooking-dna").route.auth, true);
  assert.equal(matchRoute("#/dadi-dictionary").route.auth, false);
  assert.equal(matchRoute("#/gestures").route.auth, false);
  assert.equal(matchRoute("#/rescue").route.auth, false);
  assert.equal(matchRoute("#/settings").route.auth, false);
});

test("frontend-to-backend integration: auth, recipes, sessions, uploads, timeline, twin compare, and honest error handling", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-fe-be-"));
  const backendConfig = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "frontend-backend-integration-secret-32-chars!!"
  });
  const backend = createApp({ config: backendConfig });
  const fetchAdapter = createBackendFetchAdapter(backend.handler);

  const store = createAppStore();
  store.setBackendConfig({ mode: "local", localBaseUrl: "http://127.0.0.1:3000" });
  const api = createApiClient({ store, fetchImpl: fetchAdapter });

  try {
    // 1. Live /health check
    const health = await api.getHealth();
    assert.equal(health.status, "ok");
    assert.deepEqual(health.infrastructure.keySchema, { partitionKey: "pk", sortKey: "sk" });

    // 2. Register & login via frontend API client
    const reg = await api.register({
      name: "Sunita Aaji",
      email: "fe.aaji@pune.in",
      password: "Password123!",
      kitchenRegion: "Pune",
      handSize: "small"
    });
    store.setSession(reg);
    assert.equal(store.isAuthenticated(), true);

    // 3. Recipe CRUD & Scaling
    const created = await api.createRecipe({
      title: "Frontend Pithla",
      cuisine: "Maharashtrian",
      dishType: "curry",
      servings: 2,
      visibility: "public",
      ingredients: [{ name: "Besan", quantity: 80, unit: "g", familyMeasurement: "1 steel vati" }],
      stages: [{ name: "Fodni", instruction: "Splutter rai", expectedDurationSec: 180, heatLevel: "low", sensoryCues: ["mustard_splutter"] }]
    });
    const scaled = await api.scaleRecipe(created.recipeId, 6);
    assert.equal(scaled.ingredients[0].quantity, 240);

    // 4. Session, Stage, Media Prepare + Binary Upload, Timeline, Observations
    const ses = await api.startSession({ recipeId: created.recipeId });
    const st1 = ses.stages[0].stageId;
    const prep = await api.prepareImage({ mimeType: "image/jpeg", sizeBytes: 16, fileName: "fodni.jpg", sessionId: ses.sessionId, purpose: "evidence_frame" });
    await api.uploadBinaryToSignedUrl(prep.upload, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), "image/jpeg");
    await api.addFrame(ses.sessionId, { mediaId: prep.media.mediaId, stageId: st1, timestampSec: 90, caption: "Crackling fodni", visualCues: ["mustard_splutter"] });
    await api.addObservation(ses.sessionId, { modality: "speech_transcript", provenanceClass: "user_entered", source: "manual_entry", stageId: st1, timestampSec: 100, payload: { text: "Keeping low flame" } });
    await api.updateStage(ses.sessionId, st1, { status: "completed", actualDurationSec: 185, confirmedCues: ["mustard_splutter"] });
    await api.completeSession(ses.sessionId, { actualDurationSec: 185, ratings: { overall: 5, spice: 4 } });

    const tl = await api.getTimeline(ses.sessionId);
    assert.equal(tl.stats.totalFrames, 1);
    assert.equal(tl.stats.totalObservations, 1);

    // 5. Personal Cooking Twin: Reference Pattern + Cross-Cook Comparison
    const pattern = await api.createReferencePattern({ sessionId: ses.sessionId, cookLabel: "Sunita Aaji", visibility: "public" });
    const learnerSes = await api.startSession({ recipeId: created.recipeId });
    await api.updateStage(learnerSes.sessionId, learnerSes.stages[0].stageId, { status: "completed", heatLevel: "high", actualDurationSec: 90 });
    const cmp = await api.compareTwin({ sessionId: learnerSes.sessionId, referencePatternId: pattern.patternId });
    assert.equal(cmp.aiModelUsed, false);
    assert.equal(cmp.stageComparisons[0].pacingVerdict, "too_fast");
    assert.ok(cmp.actionableNextSteps.length >= 1);

    // 6. Gesture-to-Quantity, Dadi Lookup, Recipe Rescue
    const gest = await api.estimateGesture({ gesture: "mutthi", ingredient: "poha", count: 2, inputSource: "manual_entry" });
    assert.equal(gest.visuallyDetected, false);
    const dadi = await api.lookupDadiTerm("fodni");
    assert.equal(dadi.bestMatch.termId, "dadi_tadka");
    const rsc = await api.diagnoseRescue({ problem: "too_thick", dishType: "curry" });
    assert.ok(rsc.recommendedFixes[0].whyItHelps.length > 10);

    // 7. Honest error handling — never fakes success on invalid/unreachable requests
    await assert.rejects(() => api.getRecipe("nonexistent_id"), (err) => err instanceof ApiError && err.status === 404);
    const unreachableApi = createApiClient({ store, fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
    await assert.rejects(() => unreachableApi.getHealth(), (err) => err instanceof ApiError && err.code === "NETWORK_UNREACHABLE");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("frontend UX, security, media validation, responsive CSS, and static dev server", async () => {
  // XSS escaping
  assert.equal(esc(`<script>alert("xss")</script>`), "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
  assert.ok(provenanceBadge("observed_fact").includes("Observed Fact"));
  assert.ok(statusBadge("completed").includes("completed"));

  // Client-side media validation
  assert.equal(validateSelectedMediaFile({ type: "image/jpeg", size: 2048 }, "image"), null);
  assert.match(validateSelectedMediaFile({ type: "application/pdf", size: 1024 }, "image"), /Unsupported image MIME/);
  assert.match(validateSelectedMediaFile({ type: "image/png", size: 12 * 1024 * 1024 }, "image"), /exceeds maximum image limit/);
  assert.match(validateSelectedMediaFile({ type: "video/mp4", size: 30 * 1024 * 1024 }, "video"), /exceeds maximum video limit/);

  // Responsive & editorial CSS checks (tablet + mobile + overflow guard)
  const css = fs.readFileSync(path.resolve("frontend/styles.css"), "utf8");
  assert.ok(css.includes("@media (max-width: 1024px)"));
  assert.ok(css.includes("@media (max-width: 820px)"));
  assert.ok(css.includes("overflow-x: clip"));
  assert.ok(css.includes("[hidden] { display: none !important; }"));
  assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"));
  assert.ok(css.includes("--terracotta"));
  assert.ok(css.includes("--bg-cream"));

  // Frontend static server serves index.html, /config.js, and blocks path traversal
  const { handleFrontendHttp } = createFrontendServer({
    env: { DEFAULT_BACKEND_MODE: "local", LOCAL_API_BASE_URL: "http://127.0.0.1:3000", AWS_API_BASE_URL: "https://demo.aws.test" }
  });
  const callStatic = (urlPath) => {
    const out = { status: 200, headers: {}, body: "" };
    handleFrontendHttp(
      { url: urlPath, headers: { host: "127.0.0.1:5173" } },
      { writeHead: (s, h) => { out.status = s; out.headers = h; }, end: (b) => { out.body = Buffer.isBuffer(b) ? b.toString("utf8") : String(b || ""); } }
    );
    return out;
  };

  const indexRes = callStatic("/");
  assert.equal(indexRes.status, 200);
  assert.ok(indexRes.body.includes("Andaaz Se"));

  const cfgRes = callStatic("/config.js");
  assert.equal(cfgRes.status, 200);
  assert.ok(cfgRes.body.includes("https://demo.aws.test"));

  assert.equal(callStatic("/%2e%2e/package.json").status, 403);
  assert.equal(callStatic("/.env.example").status, 403);
  assert.equal(callStatic("/test/frontend.test.mjs").status, 403);

  // Verify frontend/server.mjs boots & shuts down cleanly on SIGTERM
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["frontend/server.mjs"], { env: { ...process.env, FRONTEND_PORT: "5179" } });
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Frontend server timeout")); }, 4000);
    child.stdout.on("data", (d) => {
      if (d.toString().includes("Andaaz Se Frontend listening on http://127.0.0.1:5179")) child.kill("SIGTERM");
    });
    child.on("exit", (code) => { clearTimeout(timer); resolve(code); });
  });
  assert.equal(exitCode, 0);
});

test("frontend screens: all major views render valid editorial HTML cleanly in Demo Mode", async () => {
  const store = createAppStore();
  store.enterDemoMode();
  const api = createApiClient({ store, fetchImpl: async () => { throw new Error("Demo should not call network"); } });

  const makeMockContainer = () => ({
    innerHTML: "",
    querySelector: () => null,
    querySelectorAll: () => []
  });

  const demoSessionId = store.getState().demo.sessions[0].sessionId;
  const demoRecipeId = store.getState().demo.recipes[0].recipeId;

  const routesToRender = [
    ["#/", "Andaaz Se teaches you how your family cooks"],
    ["#/auth", "Step into your family's kitchen"],
    ["#/onboarding", "Calibrate your kitchen instincts"],
    ["#/home", "Start Cooking"],
    ["#/recipes", "Family Recipes"],
    [`#/recipes/${demoRecipeId}`, "Zanzanit Maharashtrian Pithla"],
    ["#/recipes/new", "Preserve a Family Recipe"],
    ["#/sessions", "Cook Now"],
    [`#/sessions/${demoSessionId}`, "Cooking Progress"],
    [`#/sessions/${demoSessionId}/stages`, "Cooking Stage Tracker"],
    [`#/sessions/${demoSessionId}/timeline`, "Multimodal Evidence Timeline"],
    ["#/media/video", "Upload Cooking Video"],
    ["#/media", "Cooking Photos &amp; Video Clips"],
    ["#/help", "Recipe Rescue"],
    ["#/dadi-dictionary", "Dadi Dictionary"],
    ["#/gestures", "Gesture-to-Quantity Intelligence"],
    ["#/cooking-dna", "Cooking DNA Profile"],
    ["#/twin", "Personal Cooking Twin"],
    ["#/rescue", "Recipe Rescue"],
    ["#/settings", "Backend Environment Switcher"]
  ];

  for (const [hash, expectedText] of routesToRender) {
    const { route, params } = matchRoute(hash);
    const container = makeMockContainer();
    await route.render({ container, store, api, params, navigate: () => {} });
    assert.ok(
      container.innerHTML.includes(expectedText),
      `Expected screen ${hash} (${route.name}) to contain "${expectedText}"`
    );
  }
});

test("Mission 8 navigation redesign: 5 primary sections, single nav system, profile menu, grouped hubs, and minimal Home", async () => {
  // 1. Exactly five primary navigation sections in exact order
  assert.deepEqual(
    PRIMARY_NAV_SECTIONS.map((s) => ({ id: s.id, label: s.label, href: s.href })),
    [
      { id: "home", label: "Home", href: "#/home" },
      { id: "my-recipes", label: "My Recipes", href: "#/recipes" },
      { id: "cook-now", label: "Cook Now", href: "#/sessions" },
      { id: "cooking-twin", label: "Cooking Twin", href: "#/twin" },
      { id: "kitchen-help", label: "Kitchen Help", href: "#/help" }
    ]
  );

  // 2. index.html uses ONE consistent primary navigation system (no sidebar, no mobile drawer)
  const html = fs.readFileSync(path.resolve("frontend/index.html"), "utf8");
  assert.ok(!html.includes('id="sidebar"'), "Duplicate sidebar must be removed");
  assert.ok(!html.includes('id="mobile-drawer"'), "Duplicate mobile drawer must be removed");
  assert.ok(!html.includes('id="menu-toggle"'), "Hamburger toggle for duplicate drawer must be removed");
  assert.ok(html.includes('id="profile-slot"'), "Compact profile menu slot must exist");
  assert.ok(html.includes('id="demo-banner"'), "Demo Mode banner must remain visible");

  const primaryNavMatch = html.match(/<nav[^>]*class="primary-nav[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(primaryNavMatch, "Primary desktop nav must exist");
  const primaryLinks = [...primaryNavMatch[1].matchAll(/<a\s[^>]*data-nav="([^"]+)"[^>]*>([^<]+)<\/a>/g)];
  assert.deepEqual(
    primaryLinks.map((m) => [m[1], m[2].trim()]),
    [
      ["home", "Home"],
      ["my-recipes", "My Recipes"],
      ["cook-now", "Cook Now"],
      ["cooking-twin", "Cooking Twin"],
      ["kitchen-help", "Kitchen Help"]
    ]
  );

  const bottomNavMatch = html.match(/<nav[^>]*class="bottom-nav[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(bottomNavMatch, "Mobile bottom nav must exist");
  const bottomLinks = [...bottomNavMatch[1].matchAll(/<a\s[^>]*data-nav="([^"]+)"/g)];
  assert.deepEqual(
    bottomLinks.map((m) => m[1]),
    ["home", "my-recipes", "cook-now", "cooking-twin", "kitchen-help"]
  );

  // 3. Compact profile menu contains Profile & Settings, Onboarding, and Sign Out
  const loggedInMenu = renderProfileMenuHtml({ name: "Meera Kulkarni", kitchenRegion: "Pune", role: "cook" }, false);
  assert.ok(loggedInMenu.includes('class="profile-menu"'));
  assert.ok(loggedInMenu.includes('href="#/settings"'));
  assert.ok(loggedInMenu.includes("Profile &amp; Settings"));
  assert.ok(loggedInMenu.includes('href="#/onboarding"'));
  assert.ok(loggedInMenu.includes('id="menu-signout"'));

  const loggedOutMenu = renderProfileMenuHtml(null, false);
  assert.ok(loggedOutMenu.includes('href="#/auth"'));
  assert.ok(loggedOutMenu.includes('href="#/settings"'));

  // 4. All feature routes map cleanly under the 5 primary sections or profile menu
  assert.equal(matchRoute("#/home").route.nav, "home");
  assert.equal(matchRoute("#/recipes").route.nav, "my-recipes");
  assert.equal(matchRoute("#/recipes/new").route.nav, "my-recipes");
  assert.equal(matchRoute("#/recipes/rcp_1").route.nav, "my-recipes");
  assert.equal(matchRoute("#/sessions").route.nav, "cook-now");
  assert.equal(matchRoute("#/sessions/ses_1").route.nav, "cook-now");
  assert.equal(matchRoute("#/sessions/ses_1/stages").route.nav, "cook-now");
  assert.equal(matchRoute("#/sessions/ses_1/timeline").route.nav, "cook-now");
  assert.equal(matchRoute("#/media").route.nav, "cook-now");
  assert.equal(matchRoute("#/twin").route.nav, "cooking-twin");
  assert.equal(matchRoute("#/cooking-dna").route.nav, "cooking-twin");
  assert.equal(matchRoute("#/gestures").route.nav, "cooking-twin");
  assert.equal(matchRoute("#/help").route.nav, "kitchen-help");
  assert.equal(matchRoute("#/rescue").route.nav, "kitchen-help");
  assert.equal(matchRoute("#/dadi-dictionary").route.nav, "kitchen-help");
  assert.equal(matchRoute("#/settings").route.nav, "profile");
  assert.equal(matchRoute("#/onboarding").route.nav, "profile");

  // 5. Minimal Home page shows ONLY Welcome, Start Cooking, Active Session, Cooking Twin summary, and Recent Recipes
  const store = createAppStore();
  store.enterDemoMode();
  const api = createApiClient({ store, fetchImpl: async () => { throw new Error("Demo should not call network"); } });
  const makeMockContainer = () => ({ innerHTML: "", querySelector: () => null, querySelectorAll: () => [] });

  const homeContainer = makeMockContainer();
  const homeMatch = matchRoute("#/home");
  await homeMatch.route.render({ container: homeContainer, store, api, params: {}, navigate: () => {} });
  assert.ok(homeContainer.innerHTML.includes("Namaste,"), "Home should show Welcome message");
  assert.ok(homeContainer.innerHTML.includes("Start Cooking"), "Home should show Start Cooking button");
  assert.ok(homeContainer.innerHTML.includes("Active Cooking Session"), "Home should show Active Cooking Session");
  assert.ok(homeContainer.innerHTML.includes("Cooking Twin"), "Home should show short Cooking Twin summary");
  assert.ok(homeContainer.innerHTML.includes("Recent Recipes"), "Home should show Recent Recipes");
  assert.ok(!homeContainer.innerHTML.includes("Your Cooking DNA Snapshot"), "Home must not show cluttered DNA snapshot");
  assert.ok(!homeContainer.innerHTML.includes("Recipe Rescue"), "Home must not display every feature");
  assert.ok(!homeContainer.innerHTML.includes("Dadi Dictionary"), "Home must not display every feature");

  // 6. All grouped hubs expose consistent in-section sub-navigation so no feature is hidden or deleted
  const demoSessionId = store.getState().demo.sessions[0].sessionId;
  const hubChecks = [
    ["#/sessions", "Sessions", "Media Uploads"],
    ["#/media", "Sessions", "Media Uploads"],
    [`#/sessions/${demoSessionId}/stages`, "Stage Tracker", "Evidence Timeline"],
    [`#/sessions/${demoSessionId}/timeline`, "Stage Tracker", "Evidence Timeline"],
    ["#/twin", "Personal Cooking Twin", "Gesture-to-Quantity"],
    ["#/cooking-dna", "Cooking DNA", "Gesture-to-Quantity"],
    ["#/gestures", "Personal Cooking Twin", "Cooking DNA"],
    ["#/help", "Recipe Rescue", "Dadi Dictionary"],
    ["#/rescue", "Recipe Rescue", "Dadi Dictionary"],
    ["#/dadi-dictionary", "Recipe Rescue", "Dadi Dictionary"]
  ];

  for (const [hash, labelA, labelB] of hubChecks) {
    const { route, params } = matchRoute(hash);
    const c = makeMockContainer();
    await route.render({ container: c, store, api, params, navigate: () => {} });
    assert.ok(c.innerHTML.includes('class="section-subnav"'), `${hash} must render section-subnav`);
    assert.ok(c.innerHTML.includes(labelA) && c.innerHTML.includes(labelB), `${hash} sub-nav must link grouped features`);
  }
});

test("Cook Now video upload workflow: mobile/desktop selection, progress, local end-to-end upload, honest failure & no fake AI", async () => {
  // 1. Route & Cook Now discoverability
  const videoRoute = matchRoute("#/media/video");
  assert.equal(videoRoute.route.name, "upload-video");
  assert.equal(videoRoute.route.nav, "cook-now");
  assert.equal(videoRoute.route.auth, true);

  // 2. File formatting, desktop/mobile MIME inference & strict validation
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(2048), "2.0 KB");
  assert.equal(formatFileSize(3 * 1024 * 1024), "3.00 MB");
  assert.equal(resolveMediaMimeType({ name: "tadka_iphone.MOV", type: "" }), "video/quicktime");
  assert.equal(resolveMediaMimeType({ name: "poha.mp4", type: "" }), "video/mp4");
  assert.equal(resolveMediaMimeType({ name: "momos_clip_480P.mp4", type: "application/octet-stream" }), "video/mp4");
  assert.equal(validateSelectedMediaFile({ name: "momos_clip_480P.mp4", type: "application/octet-stream", size: 8 * 1024 * 1024 }, "video"), null);
  assert.equal(validateSelectedMediaFile({ name: "tadka_iphone.MOV", type: "", size: 4 * 1024 * 1024 }, "video"), null);
  assert.match(validateSelectedMediaFile({ name: "notes.txt", type: "text/plain", size: 100 }, "video"), /Unsupported video MIME/);
  assert.match(validateSelectedMediaFile({ name: "huge.mp4", type: "video/mp4", size: 26 * 1024 * 1024 }, "video"), /exceeds maximum video limit/);

  // 3. UI markup includes desktop+mobile picker, filename/size summary, progress bar, and explicit Video Analysis Unavailable notice
  const demoStore = createAppStore();
  demoStore.enterDemoMode();
  const demoApi = createApiClient({ store: demoStore, fetchImpl: async () => { throw new Error("Demo should not call network"); } });
  const c = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  await videoRoute.route.render({ container: c, store: demoStore, api: demoApi, params: {}, navigate: () => {} });
  assert.ok(c.innerHTML.includes("Upload Cooking Video"));
  assert.ok(c.innerHTML.includes('accept="video/mp4,video/quicktime,video/webm,video/*"'));
  assert.ok(c.innerHTML.includes('id="selected-file-summary"'));
  assert.ok(c.innerHTML.includes('id="upload-progress-box"'));
  assert.ok(c.innerHTML.includes('id="ai-vision-panel"'));
  assert.ok(c.innerHTML.includes("AI Video Analysis"));

  // Sessions screen also surfaces Upload Cooking Video directly under Cook Now
  const sesContainer = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  await matchRoute("#/sessions").route.render({ container: sesContainer, store: demoStore, api: demoApi, params: {}, navigate: () => {} });
  assert.ok(sesContainer.innerHTML.includes('href="#/media/video"'));
  assert.ok(sesContainer.innerHTML.includes("Upload Cooking Video"));

  // 4. Local-mode end-to-end video upload (prepareVideo -> binary PUT with progress -> confirmMedia -> getMedia) + honest failure path
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-video-upload-"));
  const backendConfig = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "video-upload-local-integration-secret-32!!"
  });
  const backend = createApp({ config: backendConfig });
  const liveStore = createAppStore();
  liveStore.setBackendConfig({ mode: "local", localBaseUrl: "http://127.0.0.1:3000" });
  const api = createApiClient({ store: liveStore, fetchImpl: createBackendFetchAdapter(backend.handler) });

  try {
    const reg = await api.register({ name: "Meera", email: "video@pune.in", password: "Password123!" });
    liveStore.setSession(reg);
    const ses = await api.startSession({ title: "Pithla Fodni Clip", dishType: "curry", servings: 2 });

    const videoBytes = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const prep = await api.prepareVideo({
      mimeType: "video/mp4",
      sizeBytes: videoBytes.length,
      fileName: "pithla_fodni.mp4",
      purpose: "cooking_video",
      sessionId: ses.sessionId
    });
    assert.equal(prep.upload.storageProvider, "local");
    assert.equal(prep.media.status, "pending");

    const progressEvents = [];
    const putRes = await api.uploadBinaryToSignedUrl(prep.upload, videoBytes, "video/mp4", {
      onProgress: (ev) => progressEvents.push(ev.percent)
    });
    assert.ok(progressEvents.includes(100), "Upload progress callback must report 100% on completion");

    const confirmed = await api.confirmMedia(prep.media.mediaId, { ...(putRes.etag ? { etag: putRes.etag } : {}) });
    assert.equal(confirmed.status, "uploaded");

    const fetched = await api.getMedia(prep.media.mediaId);
    assert.equal(fetched.kind, "video");
    assert.equal(fetched.fileName, "pithla_fodni.mp4");
    assert.ok(fetched.download?.url?.includes("/media/local-download/"));
    const listed = await api.listMedia();
    assert.equal(listed.items[0].fileName, "pithla_fodni.mp4");

    // Honest failure: rejected storage PUT must throw UPLOAD_FAILED and leave media unconfirmed
    const failingApi = createApiClient({
      store: liveStore,
      fetchImpl: async () => ({ ok: false, status: 403, headers: { get: () => null }, text: async () => "AccessDenied" })
    });
    await assert.rejects(
      () => failingApi.uploadBinaryToSignedUrl(prep.upload, videoBytes, "video/mp4"),
      (err) => err instanceof ApiError && err.code === "UPLOAD_FAILED" && err.status === 403
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Mission 10 AWS config & honest /health classification: normalizes URL and detects starter Lambda stub", () => {
  assert.equal(DEFAULT_AWS_API_URL, "https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com");
  assert.equal(
    normalizeBaseUrl(" https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com/health/ "),
    "https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com"
  );
  assert.equal(normalizeBaseUrl("http://127.0.0.1:3000///"), "http://127.0.0.1:3000");

  // Starter Lambda stub must never be reported as a connected full backend
  const stub = classifyHealthResponse({
    success: true,
    message: "Andaaz Se API is running!",
    project: "Andaaz Se",
    version: "1.0.0"
  });
  assert.equal(stub.kind, "stub");
  assert.match(stub.message, /starter Lambda stub/i);

  // Real full backend health payload is classified as full
  const full = classifyHealthResponse({
    status: "ok",
    storageBackend: "dynamodb",
    infrastructure: { dynamoTable: "AndaazSeData", s3Bucket: "andaazse7319" }
  });
  assert.equal(full.kind, "full");
});

test("route lifecycle: disposes active view, aborts signal, and cleans up stale async renders", async () => {
  const lifecycle = createRouteLifecycle();
  const events = [];

  let resolveSlowView;
  const slowMount = lifecycle.mount(async (signal) => {
    signal.addEventListener("abort", () => events.push("slow-aborted"));
    await new Promise((r) => { resolveSlowView = r; });
    return () => events.push("slow-cleanup");
  });

  // Navigate to a fast view BEFORE slowView finishes loading
  await lifecycle.mount(async (signal) => {
    signal.addEventListener("abort", () => events.push("fast-aborted"));
    events.push("fast-mounted");
    return () => events.push("fast-cleanup");
  });

  // Now slowView resolves late — its cleanup must run immediately without displacing fastView
  resolveSlowView();
  await slowMount;

  assert.deepEqual(events, ["slow-aborted", "fast-mounted", "slow-cleanup"]);

  lifecycle.disposeCurrent();
  assert.deepEqual(events, ["slow-aborted", "fast-mounted", "slow-cleanup", "fast-aborted", "fast-cleanup"]);
});

test("media view polling lifecycle: navigating away stops AI/video polling and preserves unsaved forms on next route", async () => {
  const lifecycle = createRouteLifecycle();
  const listeners = new Map();
  let html = "";
  const container = {
    isConnected: true,
    get innerHTML() { return html; },
    set innerHTML(val) { html = val; listeners.clear(); },
    querySelector(sel) {
      return {
        addEventListener(evt, fn) { listeners.set(`${sel}:${evt}`, fn); },
        value: "",
        disabled: false
      };
    },
    querySelectorAll() { return []; }
  };

  let aiPollCalls = 0;
  let videoPollCalls = 0;
  const store = createAppStore();
  store.setBackendConfig({ mode: "local", localBaseUrl: "http://127.0.0.1:3000" });

  const mockApi = {
    async listMedia() {
      return { items: [{ mediaId: "med_1", kind: "video", status: "uploaded", fileName: "momo.mp4", sizeBytes: 1000 }] };
    },
    async listSessions() { return { items: [] }; },
    async listVideoJobs() {
      return { items: [{ jobId: "vjob_1", mediaId: "med_1", status: "completed", extractedFrameCount: 6, intervalSec: 5 }] };
    },
    async getVideoJob() {
      videoPollCalls += 1;
      return { jobId: "vjob_1", mediaId: "med_1", status: "processing", extractedFrameCount: 0, intervalSec: 5, frames: [] };
    },
    async listAiProviders() { return { activeVisionProvider: { id: "ollama_vlm", modelId: "qwen3.5:2b" } }; },
    async getVideoAnalysis() { return { mediaId: "med_1", latestJob: null, summary: { ingredients: [], utensils: [], actions: [], stages: [] }, observations: [] }; },
    async analyzeVideo() {
      return { jobId: "aijob_1", mediaId: "med_1", status: "analyzing", modelId: "qwen3.5:2b", totalFramesToAnalyze: 6, framesAnalyzed: 1 };
    },
    async getAiJob() {
      aiPollCalls += 1;
      return { jobId: "aijob_1", mediaId: "med_1", status: "analyzing", totalFramesToAnalyze: 6, framesAnalyzed: 2 };
    }
  };

  // Mount Upload Cooking Video view and trigger AI analysis (which starts polling)
  await lifecycle.mount((signal) =>
    renderMediaView({ container, store, api: mockApi, defaultKind: "video", signal })
  );
  const analyseClick = listeners.get("#btn-analyse-video:click");
  assert.ok(typeof analyseClick === "function", "Analyse Video button handler should be attached");
  await analyseClick();

  const videoCallsBeforeNav = videoPollCalls;
  const aiCallsBeforeNav = aiPollCalls;

  // Immediately navigate away to Recipe Editor with unsaved user draft
  const unsavedRecipeHtml = `<form id="recipe-editor"><input value="Aaji Special Poha Draft" /></form>`;
  await lifecycle.mount(() => {
    container.innerHTML = unsavedRecipeHtml;
  });

  // Wait past both video (600ms) and AI (1500ms) polling timers
  await new Promise((r) => setTimeout(r, 1750));

  assert.equal(aiPollCalls, aiCallsBeforeNav, "AI polling must stop completely after navigating away");
  assert.equal(videoPollCalls, videoCallsBeforeNav, "Video polling must stop completely after navigating away");
  assert.equal(container.innerHTML, unsavedRecipeHtml, "Navigating away must preserve unsaved form HTML on the new route");
});

test("Mission 17 frontend provenance badges & pending video recipe draft store lifecycle", () => {
  assert.match(recipeProvenanceBadge("visually_observed"), /Visually Observed/);
  assert.match(recipeProvenanceBadge("user_confirmed"), /User Confirmed/);
  assert.match(recipeProvenanceBadge("estimated"), /Estimated/);
  assert.match(recipeProvenanceBadge("user_supplied"), /User Supplied/);

  const store = createAppStore();
  assert.equal(store.getPendingRecipeDraft(), null);
  store.setPendingRecipeDraft({ mediaId: "med_momo", title: "Momo Chutney (Video Draft)" });
  assert.equal(store.getPendingRecipeDraft().mediaId, "med_momo");
  store.clearPendingRecipeDraft();
  assert.equal(store.getPendingRecipeDraft(), null);
});

test("Integrated Cooking Twin experience: native #/twin route, interactive profiles/stages/observations/video, clean chrome, connected links & zero user mutation", async () => {
  // 1. Separate Judge Demo route and loud demo chrome are removed
  assert.equal(matchRoute("#/judge-demo").route.name, "landing", "Separate #/judge-demo route must be removed");
  const twinRoute = matchRoute("#/twin");
  assert.equal(twinRoute.route.name, "twin");
  assert.equal(twinRoute.route.nav, "cooking-twin");
  assert.equal(twinRoute.route.auth, false, "Cooking Twin should open directly from the primary nav");

  const indexHtml = fs.readFileSync(path.resolve("frontend/index.html"), "utf8");
  assert.ok(!indexHtml.includes("DEMO MODE:"), "Loud DEMO MODE banner copy must be removed");
  assert.ok(!indexHtml.includes("Connect Live Backend"), "Connect Live Backend banner CTA must be removed");

  const store = createAppStore();
  const snapshotBefore = JSON.stringify(store.getState());
  const mockApi = {
    listRecipes: async () => ({ items: [] }),
    listSessions: async () => ({ items: [] }),
    listReferencePatterns: async () => ({ items: [] }),
    getTwinSummary: async () => ({ readiness: "learning", archetype: "Cook", completedSessions: 0, publishedReferencePatterns: 0 })
  };

  // Landing & Dashboard link straight to real #/twin (no separate Explore Judge Demo button)
  const landingEl = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  await matchRoute("#/").route.render({ container: landingEl, store, api: mockApi, params: {}, navigate: () => {} });
  assert.ok(!landingEl.innerHTML.includes("Explore Judge Demo"));
  assert.ok(landingEl.innerHTML.includes('href="#/twin"'));

  const dashEl = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  await matchRoute("#/home").route.render({ container: dashEl, store, api: mockApi, params: {}, navigate: () => {} });
  assert.ok(!dashEl.innerHTML.includes("Explore Judge Demo"));
  assert.ok(dashEl.innerHTML.includes('href="#/twin"'));

  // 2. Render integrated Cooking Twin (#/twin) and test all interactive controls
  let listeners = new Map();
  const makeGroup = (prefix, values) => values.map((v) => ({
    dataset: { [prefix]: v },
    addEventListener: (_ev, fn) => listeners.set(`${prefix}:${v}`, fn)
  }));

  const makeContainer = () => ({
    _html: "",
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = v;
      listeners = new Map();
    },
    querySelector: (sel) => ({
      paused: true,
      textContent: "",
      play: async () => {},
      pause: () => {},
      addEventListener: (ev, fn) => listeners.set(`${sel}:${ev}`, fn)
    }),
    querySelectorAll: (sel) => {
      if (sel === "[data-twin-tab]") return makeGroup("twinTab", ["featured", "compare", "patterns", "save"]);
      if (sel === "[data-profile-focus]") return makeGroup("profileFocus", ["both", "aaji", "sneha"]);
      if (sel === "[data-obs-filter]") return makeGroup("obsFilter", ["all", "confirmed", "uncertain", "unavailable"]);
      if (sel === "[data-stage-index]") return makeGroup("stageIndex", ["0", "1", "2", "3", "4"]);
      return [];
    }
  });

  const container = makeContainer();
  await twinRoute.route.render({ container, store, api: mockApi, params: {}, navigate: () => {} });

  // Clean product presentation with honest provenance in <details> (no Judge Demo / Sample Demo Data badges)
  assert.ok(container.innerHTML.includes('id="twin-featured-experience"'));
  assert.ok(container.innerHTML.includes("Example cooking profiles"));
  assert.ok(container.innerHTML.includes("About this illustrative comparison &amp; evidence provenance"));
  assert.ok(!container.innerHTML.includes("Judge Demo Mode"));
  assert.ok(!container.innerHTML.includes("Sample Demo Data"));

  // Core Cooking Twin content: profiles, dish, video, observations, stages, ingredients/utensils, insights, connected links
  assert.ok(container.innerHTML.includes("Maharashtrian Poha"));
  assert.ok(container.innerHTML.includes("Aaji (Grandmother)"));
  assert.ok(container.innerHTML.includes("Sneha"));
  assert.ok(container.innerHTML.includes('id="twin-demo-video"'));
  assert.ok(container.innerHTML.includes("/demo-assets/cooking-twin-demo.mp4"));
  assert.ok(container.innerHTML.includes("Heavy kadhai"));
  assert.ok(container.innerHTML.includes("Non-stick pan"));
  assert.ok(container.innerHTML.includes("Key Cooking Style Differences"));
  assert.ok(container.innerHTML.includes("What Both Cooks Share"));
  assert.ok(container.innerHTML.includes("Missing &amp; Uncertain Evidence"));
  assert.ok(container.innerHTML.includes("How Sneha Can Match Aaji's Poha Texture"));
  assert.ok(container.innerHTML.includes('href="#/recipes"'));
  assert.ok(container.innerHTML.includes('href="#/sessions"'));
  assert.ok(container.innerHTML.includes('href="#/dadi-dictionary"'));

  // Interactive profile switching: focus Aaji then Sneha
  listeners.get("profileFocus:aaji")();
  assert.ok(container.innerHTML.includes("Signature Cooking Actions"));
  assert.ok(container.innerHTML.includes("Gentle colander rinse"));
  listeners.get("profileFocus:sneha")();
  assert.ok(container.innerHTML.includes("Fast Weekday Cook"));
  assert.ok(container.innerHTML.includes("Open-pan stirring"));

  // Interactive stage navigation
  listeners.get("#btn-stage-next:click")();
  assert.ok(container.innerHTML.includes("Fodni &amp; peanut roast"));
  assert.ok(container.innerHTML.includes("Fodni &amp; onions together"));

  // Interactive observation filter
  listeners.get("obsFilter:uncertain")();
  assert.ok(container.innerHTML.includes("Exact salt &amp; sugar pinch amount"));
  assert.ok(!container.innerHTML.includes("Thick poha rinsed &amp; rested"));

  // Switch to existing Your Session Comparisons tab seamlessly
  listeners.get("#btn-open-session-compare:click")();
  assert.ok(container.innerHTML.includes("Sign in to compare your own cooking sessions"));

  // Zero mutation to store / real user state
  assert.equal(JSON.stringify(store.getState()), snapshotBefore);

  // 3. Frontend server streams the existing project MP4 with Range (206) support (in-process, zero sockets)
  const { handleFrontendHttp } = createFrontendServer();
  const { Writable } = await import("node:stream");
  const rangeResult = await new Promise((resolve, reject) => {
    let statusCode = 0;
    let headers = {};
    const chunks = [];
    const res = new Writable({
      write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); }
    });
    res.writeHead = (code, hdrs) => { statusCode = code; headers = hdrs || {}; return res; };
    res.on("finish", () => resolve({ statusCode, headers, body: Buffer.concat(chunks) }));
    res.on("error", reject);
    handleFrontendHttp({ url: "/demo-assets/cooking-twin-demo.mp4", headers: { host: "127.0.0.1:5173", range: "bytes=0-1023" } }, res);
  });
  assert.equal(rangeResult.statusCode, 206);
  assert.equal(rangeResult.headers["Content-Type"], "video/mp4");
  assert.equal(rangeResult.headers["Accept-Ranges"], "bytes");
  assert.match(rangeResult.headers["Content-Range"] || "", /^bytes 0-1023\/\d+$/);
  assert.equal(rangeResult.body.length, 1024);
  assert.equal(rangeResult.body.subarray(4, 8).toString("ascii"), "ftyp");
});

test("Andaaz Se 2.0 redesign: Home feed, Visual Cookbook favorites/collections, Cook Now studio timer/checklist, Kitchen Help companion & Profile identity", async () => {
  const store = createAppStore();
  store.enterDemoMode();
  const api = createApiClient({ store, fetchImpl: async () => { throw new Error("Demo mode should stay offline"); } });

  const makeMock = () => {
    let html = "";
    const listeners = new Map();
    return {
      listeners,
      get innerHTML() { return html; },
      set innerHTML(v) { html = v; listeners.clear(); },
      querySelector: (sel) => ({
        addEventListener: (ev, fn) => listeners.set(`${sel}:${ev}`, fn),
        textContent: "",
        focus: () => {}
      }),
      querySelectorAll: (sel) => {
        if (sel === "[data-story-id]") return [{ dataset: { storyId: "story_aaji_poha" }, addEventListener: (_e, fn) => listeners.set("story:aaji", fn) }];
        if (sel === "[data-collection]") return [{ dataset: { collection: "favorites" }, addEventListener: (_e, fn) => listeners.set("col:favorites", fn) }];
        return [];
      }
    };
  };

  // 1. Recipe detail records recently viewed & favorite toggle works cleanly
  const demoRecipeId = store.getState().demo.recipes[0].recipeId;
  const detailEl = makeMock();
  await matchRoute(`#/recipes/${demoRecipeId}`).route.render({ container: detailEl, store, api, params: { recipeId: demoRecipeId }, navigate: () => {} });
  assert.deepEqual(store.getRecentlyViewedRecipeIds(), [demoRecipeId]);
  assert.equal(store.toggleFavoriteRecipe(demoRecipeId), true);
  assert.equal(store.isFavoriteRecipe(demoRecipeId), true);

  // 2. Home personalized kitchen feed: search, stories, featured dish, recently viewed, Maharashtrian & seasonal discovery, memories
  const homeEl = makeMock();
  await matchRoute("#/home").route.render({ container: homeEl, store, api, params: {}, navigate: () => {} });
  assert.ok(homeEl.innerHTML.includes('id="home-kitchen-feed"'));
  assert.ok(homeEl.innerHTML.includes('id="home-search-form"'));
  assert.ok(homeEl.innerHTML.includes("Family Cooking Stories"));
  assert.ok(homeEl.innerHTML.includes("Featured Dish of the Day"));
  assert.ok(homeEl.innerHTML.includes("Recently Viewed Recipes"));
  assert.ok(homeEl.innerHTML.includes("Maharashtrian Food Discovery"));
  assert.ok(homeEl.innerHTML.includes("Seasonal &amp; Comfort Picks"));
  assert.ok(homeEl.innerHTML.includes("Family Cooking Memories"));

  // Interactive story tap opens cue preview
  homeEl.listeners.get("story:aaji")();
  assert.ok(homeEl.innerHTML.includes('id="home-story-preview"'));

  // 3. My Recipes visual cookbook consumes pending search & filters Favorites collection
  store.setPendingRecipeSearch("Pithla");
  const recipesEl = makeMock();
  await matchRoute("#/recipes").route.render({ container: recipesEl, store, api, params: {}, navigate: () => {} });
  assert.ok(recipesEl.innerHTML.includes('id="visual-cookbook"'));
  assert.ok(recipesEl.innerHTML.includes('value="Pithla"'));
  assert.ok(recipesEl.innerHTML.includes("Favorites (1)"));
  recipesEl.listeners.get("col:favorites")();
  assert.ok(recipesEl.innerHTML.includes("Zanzanit Maharashtrian Pithla"));

  // 4. Cook Now interactive studio: step-by-step stage card, timer, ingredient checklist & clean unmount cleanup
  const demoSessionId = store.getState().demo.sessions[0].sessionId;
  const studioEl = makeMock();
  const cleanupTimer = await matchRoute(`#/sessions/${demoSessionId}`).route.render({
    container: studioEl,
    store,
    api,
    params: { sessionId: demoSessionId },
    navigate: () => {}
  });
  assert.ok(studioEl.innerHTML.includes('id="cooking-studio-workspace"'));
  assert.ok(studioEl.innerHTML.includes('id="studio-active-stage"'));
  assert.ok(studioEl.innerHTML.includes('id="studio-timer"'));
  assert.ok(studioEl.innerHTML.includes('id="studio-ingredient-checklist"'));
  assert.ok(studioEl.innerHTML.includes("Besan (Gram flour)"));
  assert.ok(studioEl.innerHTML.includes('href="#/media/video"'));
  assert.equal(typeof cleanupTimer, "function");
  cleanupTimer();

  // 5. Kitchen Help companion: Recipe Rescue + Ingredient Substitutions + Common Kitchen Questions
  const helpEl = makeMock();
  await matchRoute("#/help").route.render({ container: helpEl, store, api, params: {}, navigate: () => {} });
  assert.ok(helpEl.innerHTML.includes("Recipe Rescue"));
  assert.ok(helpEl.innerHTML.includes('id="kitchen-substitutions"'));
  assert.ok(helpEl.innerHTML.includes("Goda Masala"));
  assert.ok(helpEl.innerHTML.includes('id="kitchen-qa"'));

  // 6. Profile Personal Cooking Identity: real saved recipes, history, family references & settings
  const profileEl = makeMock();
  await matchRoute("#/settings").route.render({ container: profileEl, store, api, params: {}, navigate: () => {} });
  assert.ok(profileEl.innerHTML.includes('id="profile-identity-view"'));
  assert.ok(profileEl.innerHTML.includes("Personal Cooking Identity"));
  assert.ok(profileEl.innerHTML.includes("Saved Recipes"));
  assert.ok(profileEl.innerHTML.includes("Cooking History"));
  assert.ok(profileEl.innerHTML.includes("Family References"));
  assert.ok(profileEl.innerHTML.includes("Backend Environment Switcher"));

  // 7. Responsive CSS rules cover desktop, tablet, and mobile breakpoints
  const css = fs.readFileSync(path.resolve("frontend/styles.css"), "utf8");
  assert.ok(css.includes(".story-rail") && css.includes(".discovery-rail") && css.includes(".cookbook-grid"));
  assert.ok(css.includes("@media (max-width: 960px)") && css.includes("@media (max-width: 680px)"));
});
