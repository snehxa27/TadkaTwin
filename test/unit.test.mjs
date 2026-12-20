import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { hashPassword, verifyPassword, signJwt, verifyJwt } from "../src/lib/auth.mjs";
import { createS3PresignedUrl, signAwsRequest, deleteS3Object } from "../src/aws/sigv4.mjs";
import { loadConfig } from "../src/config.mjs";
import { corsHeaders, normalizeEvent } from "../src/lib/http.mjs";
import { createLocalStore } from "../src/db/localStore.mjs";
import { createDynamoStore, marshallItem, unmarshallItem } from "../src/db/dynamoStore.mjs";
import { estimateGestureQuantity } from "../src/modules/gestureIntelligence.mjs";
import { scaleRecipeIngredients } from "../src/modules/recipes.mjs";
import { evaluateFrameCues, buildEvidenceTimeline } from "../src/modules/frames.mjs";
import { computeDnaFromHistory } from "../src/modules/cookingDna.mjs";
import {
  adaptRecipeForDna,
  predictOutcomeForDna,
  buildReferencePatternSignature,
  compareSessionToReference
} from "../src/modules/cookingTwin.mjs";
import { diagnoseCookingProblem } from "../src/modules/recipeRescue.mjs";

const TEST_SECRET = "unit-test-secret-with-more-than-32-characters-1234";

test("auth: scrypt password hashing and verification edge cases", async () => {
  const hash = await hashPassword("DadiMasala@2026");
  assert.ok(hash.startsWith("scrypt$"));
  assert.equal(await verifyPassword("DadiMasala@2026", hash), true);
  assert.equal(await verifyPassword("wrong-password", hash), false);
  assert.equal(await verifyPassword("DadiMasala@2026", "malformed"), false);
  assert.equal(await verifyPassword("DadiMasala@2026", "scrypt$salt$"), false);
  assert.equal(await verifyPassword("DadiMasala@2026", "scrypt$salt$zzzz"), false);
  assert.equal(await verifyPassword(null, hash), false);
});

test("auth: HS256 JWT sign, verify, type check, nbf, size limit, and tamper detection", () => {
  const token = signJwt({ sub: "usr_1", email: "a@b.com", type: "access" }, TEST_SECRET, 60);
  const claims = verifyJwt(token, TEST_SECRET, "access");
  assert.equal(claims.sub, "usr_1");

  // Wrong expected type rejected
  assert.throws(() => verifyJwt(token, TEST_SECRET, "refresh"), /Invalid token type/);

  // Tampered payload rejected
  const parts = token.split(".");
  const tamperedPayload = Buffer.from(JSON.stringify({ sub: "usr_admin", type: "access", exp: 9999999999 })).toString("base64url");
  assert.throws(() => verifyJwt(`${parts[0]}.${tamperedPayload}.${parts[2]}`, TEST_SECRET, "access"), /Invalid token signature/);

  // Expired token rejected
  const expired = signJwt({ sub: "usr_1", type: "access" }, TEST_SECRET, -10);
  assert.throws(() => verifyJwt(expired, TEST_SECRET, "access"), /expired/);

  // Future nbf claim rejected
  const futureNbf = signJwt({ sub: "usr_1", type: "access", nbf: Math.floor(Date.now() / 1000) + 300 }, TEST_SECRET, 600);
  assert.throws(() => verifyJwt(futureNbf, TEST_SECRET, "access"), /not active yet/);

  // Oversized token rejected
  assert.throws(() => verifyJwt("a".repeat(5000), TEST_SECRET, "access"), /Invalid authentication token/);
});

test("aws sigv4: generates valid S3 presigned URL and signed headers", () => {
  const now = new Date("2026-12-19T10:00:00.000Z");
  const presigned = createS3PresignedUrl({
    method: "PUT",
    bucket: "andaazse7319",
    key: "users/usr_1/images/med_1.jpg",
    region: "us-east-1",
    expiresIn: 900,
    contentType: "image/jpeg",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    sessionToken: "temp-session-token",
    now
  });

  assert.equal(presigned.method, "PUT");
  assert.ok(presigned.url.startsWith("https://andaazse7319.s3.us-east-1.amazonaws.com/users/usr_1/images/med_1.jpg?"));
  assert.ok(presigned.url.includes("X-Amz-Algorithm=AWS4-HMAC-SHA256"));
  assert.ok(presigned.url.includes("X-Amz-Security-Token=temp-session-token"));
  assert.ok(presigned.url.includes("X-Amz-SignedHeaders=content-type%3Bhost"));
  assert.match(presigned.url, /X-Amz-Signature=[0-9a-f]{64}$/);

  const headers = signAwsRequest({
    method: "POST",
    host: "dynamodb.us-east-1.amazonaws.com",
    path: "/",
    body: '{"TableName":"AndaazSeData"}',
    region: "us-east-1",
    service: "dynamodb",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    now
  });
  assert.ok(headers.authorization.startsWith("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261219/us-east-1/dynamodb/aws4_request"));
  assert.equal(headers["x-amz-date"], "20261219T100000Z");
});

test("db: DynamoDB pk/sk marshall/unmarshall, mocked operations, throttling, and non-JSON errors", async () => {
  const original = {
    pk: "RECIPE#rcp_1",
    sk: "META",
    servings: 4,
    active: true,
    note: null,
    tags: ["dal", "tadka"],
    nested: { heat: "sim", duration: 120 }
  };
  const marshalled = marshallItem(original);
  assert.deepEqual(unmarshallItem(marshalled), original);

  const calls = [];
  const fakeFetch = async (url, init) => {
    const target = init.headers["x-amz-target"];
    const body = JSON.parse(init.body);
    calls.push({ url, target, body });
    if (target.endsWith(".GetItem")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ Item: marshalled }) };
    }
    if (target.endsWith(".Query")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ Items: [marshalled] }) };
    }
    return { ok: true, status: 200, text: async () => "{}" };
  };

  const ddb = createDynamoStore({
    tableName: "AndaazSeData",
    region: "us-east-1",
    accessKeyId: "AKIA_TEST",
    secretAccessKey: "SECRET_TEST",
    fetchImpl: fakeFetch
  });

  await ddb.putItem(original, { ifNotExists: true });
  const got = await ddb.getItem("RECIPE#rcp_1", "META");
  const queried = await ddb.queryByPk("RECIPE#rcp_1", { skPrefix: "ME" });
  await ddb.deleteItem("RECIPE#rcp_1", "META");

  assert.equal(got.pk, "RECIPE#rcp_1");
  assert.equal(queried.length, 1);
  assert.equal(calls[0].target, "DynamoDB_20120810.PutItem");
  assert.equal(calls[0].body.TableName, "AndaazSeData");
  assert.deepEqual(calls[0].body.ExpressionAttributeNames, { "#pk": "pk", "#sk": "sk" });
  assert.deepEqual(calls[1].body.Key, { pk: { S: "RECIPE#rcp_1" }, sk: { S: "META" } });
  assert.equal(calls[2].target, "DynamoDB_20120810.Query");

  // Throttling maps cleanly to 503 DATABASE_THROTTLED
  const throttledDb = createDynamoStore({
    accessKeyId: "AKIA_TEST",
    secretAccessKey: "SECRET_TEST",
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ __type: "com.amazonaws.dynamodb.v20120810#ThrottlingException", message: "Slow down" })
    })
  });
  await assert.rejects(() => throttledDb.getItem("a", "b"), (err) => err.statusCode === 503 && err.code === "DATABASE_THROTTLED");

  // Non-JSON gateway error handled without SyntaxError
  const badGatewayDb = createDynamoStore({
    accessKeyId: "AKIA_TEST",
    secretAccessKey: "SECRET_TEST",
    fetchImpl: async () => ({ ok: false, status: 502, text: async () => "<html>Bad Gateway</html>" })
  });
  await assert.rejects(() => badGatewayDb.getItem("a", "b"), (err) => err.statusCode === 502 && err.code === "DynamoDBError");
});

test("db: localStore pk/sk file persistence and conditional put", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-store-"));
  const file = path.join(tmpDir, "db.json");
  try {
    const store1 = createLocalStore({ filePath: file });
    await store1.putItem({ pk: "EMAIL#a@b.com", sk: "PROFILE", userId: "u1" }, { ifNotExists: true });
    await assert.rejects(
      () => store1.putItem({ pk: "EMAIL#a@b.com", sk: "PROFILE", userId: "u2" }, { ifNotExists: true }),
      (err) => err.code === "ConditionalCheckFailedException"
    );

    const store2 = createLocalStore({ filePath: file });
    const reloaded = await store2.getItem("EMAIL#a@b.com", "PROFILE");
    assert.equal(reloaded.userId, "u1");
    store1.close();
    store2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("db: localStore safely migrates legacy JSON data without deleting original file", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-migrate-"));
  const jsonFile = path.join(tmpDir, "andaazse.json");
  try {
    const legacySeed = [
      { pk: "USER#u_legacy", sk: "PROFILE", entityType: "USER", userId: "u_legacy", name: "Aaji" },
      { pk: "RECIPE#r_poha", sk: "META", entityType: "RECIPE", recipeId: "r_poha", title: "Kanda Poha" }
    ];
    fs.writeFileSync(jsonFile, JSON.stringify(legacySeed, null, 2), "utf8");

    const store = createLocalStore({ filePath: jsonFile });
    assert.equal(store.storageEngine, "sqlite");
    const migratedUser = await store.getItem("USER#u_legacy", "PROFILE");
    const migratedRecipe = await store.getItem("RECIPE#r_poha", "META");
    assert.equal(migratedUser?.name, "Aaji");
    assert.equal(migratedRecipe?.title, "Kanda Poha");

    // Original JSON file must remain preserved untouched
    const origRaw = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
    assert.equal(origRaw.length, 2);

    // Subsequent writes go to SQLite and survive reopen
    await store.putItem({ pk: "RECIPE#r_pithla", sk: "META", entityType: "RECIPE", recipeId: "r_pithla", title: "Zunka" });
    store.close();

    const reopened = createLocalStore({ filePath: jsonFile });
    assert.equal((await reopened.getItem("RECIPE#r_pithla", "META"))?.title, "Zunka");
    assert.equal((await reopened.getItem("RECIPE#r_poha", "META"))?.title, "Kanda Poha");
    reopened.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("db: localStore concurrent multi-process API and worker writes never overwrite newer data", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-concurrent-"));
  const file = path.join(tmpDir, "andaazse.json");
  const storeModuleUrl = new URL("../src/db/localStore.mjs", import.meta.url).href;

  function runChildWriter(role, count) {
    return new Promise((resolve, reject) => {
      const script = `
        import { createLocalStore } from ${JSON.stringify(storeModuleUrl)};
        const store = createLocalStore({ filePath: ${JSON.stringify(file)} });
        let conflicts = 0;
        for (let i = 0; i < ${count}; i++) {
          await store.putItem({
            pk: "CONCURRENT#${role}",
            sk: "ITEM#" + String(i).padStart(3, "0"),
            entityType: "TEST_ITEM",
            role: ${JSON.stringify(role)},
            idx: i
          });
          // Both processes also race on a shared conditional key
          if (i === 5) {
            try {
              await store.putItem({ pk: "SHARED_LOCK", sk: "ONLY_ONE", winner: ${JSON.stringify(role)} }, { ifNotExists: true });
            } catch (err) {
              if (err.code === "ConditionalCheckFailedException") conflicts++;
              else throw err;
            }
          }
        }
        store.close();
        process.stdout.write(JSON.stringify({ role: ${JSON.stringify(role)}, conflicts }));
      `;
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { err += d; });
      child.on("close", (code) => {
        if (code !== 0) return reject(new Error(`Child ${role} failed (${code}): ${err}`));
        resolve(JSON.parse(out));
      });
    });
  }

  try {
    // Open an already-running API store instance BEFORE worker process runs
    const longLivedApiStore = createLocalStore({ filePath: file });
    await longLivedApiStore.putItem({ pk: "USER#u1", sk: "RECIPE#initial", title: "Initial Poha" });

    // Launch two concurrent OS child processes (simulated API + background worker)
    const [apiRes, workerRes] = await Promise.all([
      runChildWriter("api", 25),
      runChildWriter("worker", 25)
    ]);

    // Long-lived store must immediately see all writes from BOTH child processes without restart
    const apiItems = await longLivedApiStore.queryByPk("CONCURRENT#api");
    const workerItems = await longLivedApiStore.queryByPk("CONCURRENT#worker");
    const initialRecipe = await longLivedApiStore.getItem("USER#u1", "RECIPE#initial");

    assert.equal(apiItems.length, 25, "All 25 API writes must survive concurrent worker writes");
    assert.equal(workerItems.length, 25, "All 25 worker writes must survive concurrent API writes");
    assert.equal(initialRecipe?.title, "Initial Poha", "Pre-existing rows must remain intact");

    // Exactly one process won the atomic ifNotExists lock, and the other received ConditionalCheckFailedException
    assert.equal(apiRes.conflicts + workerRes.conflicts, 1, "Cross-process conditional put must allow exactly one winner");
    const winner = await longLivedApiStore.getItem("SHARED_LOCK", "ONLY_ONE");
    assert.ok(winner?.winner === "api" || winner?.winner === "worker");

    longLivedApiStore.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("gesture-to-quantity: density-aware estimates and hand scaling", () => {
  const haldi = estimateGestureQuantity({ gesture: "chutki", ingredient: "haldi", count: 1, handSize: "medium" });
  const namak = estimateGestureQuantity({ gesture: "chutki", ingredient: "namak", count: 1, handSize: "medium" });
  const largeHandNamak = estimateGestureQuantity({ gesture: "chutki", ingredient: "namak", count: 1, handSize: "large" });
  const dhaniya = estimateGestureQuantity({ gesture: "mutthi", ingredient: "hara dhaniya", count: 1 });

  assert.ok(namak.estimate.grams.estimated > haldi.estimate.grams.estimated);
  assert.ok(largeHandNamak.estimate.grams.estimated > namak.estimate.grams.estimated);
  assert.ok(dhaniya.estimate.grams.estimated > 8 && dhaniya.estimate.grams.estimated < 15);
  assert.equal(haldi.visionInferenceOnServer, false);
  assert.throws(() => estimateGestureQuantity({ gesture: "bucket", ingredient: "salt" }), /Unsupported gesture/);
});

test("recipes & frames: ingredient scaling and deterministic frame cue evaluation", () => {
  const scaled = scaleRecipeIngredients(
    {
      servings: 2,
      ingredients: [
        { name: "Toor dal", quantity: 100, unit: "g" },
        { name: "Hing", quantity: null, andaazUnit: "1 chutki" }
      ]
    },
    6
  );
  assert.equal(scaled.scaleFactor, 3);
  assert.equal(scaled.ingredients[0].quantity, 300);
  assert.ok(scaled.ingredients[1].scaledNote.includes("3.0x"));

  const evalResult = evaluateFrameCues(["oil_separation", "charred_spots"], ["oil_separation", "golden_brown"]);
  assert.equal(evalResult.aiVisionApplied, false);
  assert.equal(evalResult.stageCueCoveragePct, 50);
  assert.equal(evalResult.warnings.length, 1);
  assert.equal(evalResult.warnings[0].cue, "charred_spots");
});

test("cooking DNA & Personal Cooking Twin: history aggregation, recipe adaptation, and risk prediction", () => {
  const sessions = [
    {
      status: "completed",
      cuisine: "Punjabi",
      dishType: "curry",
      recipeId: "rcp_1",
      expectedDurationSec: 1200,
      actualDurationSec: 960,
      ratings: { overall: 4, spice: 5, salt: 3, richness: 4, tanginess: 3, sweetness: 2, aroma: 5 },
      deviations: [{ ingredient: "red chili powder", direction: "more" }]
    },
    {
      status: "completed",
      cuisine: "Punjabi",
      dishType: "dal",
      recipeId: "rcp_2",
      expectedDurationSec: 1000,
      actualDurationSec: 800,
      ratings: { overall: 5, spice: 5, salt: 3, richness: 4, tanginess: 4, sweetness: 2, aroma: 5 },
      deviations: [{ ingredient: "green chili", direction: "more" }]
    },
    {
      status: "completed",
      cuisine: "South Indian",
      dishType: "curry",
      recipeId: null,
      expectedDurationSec: 1000,
      actualDurationSec: 820,
      ratings: { overall: 4, spice: 4, salt: 3, richness: 3, tanginess: 4, sweetness: 2, aroma: 4 },
      deviations: []
    }
  ];
  const rescues = [{ worked: true }, { worked: true }, { worked: false }];
  const dna = computeDnaFromHistory({ sessions, rescues });

  assert.equal(dna.stats.completedSessions, 3);
  assert.ok(dna.flavorProfile.spiceTolerance > 85);
  assert.ok(dna.tendencies.avgTimingDeltaPct < -15);
  assert.equal(dna.tendencies.rescueSuccessRate, 66.7);
  assert.equal(dna.tendencies.preferredHeatStyle, "high_quick");

  const recipe = {
    recipeId: "rcp_paneer",
    title: "Dahi Paneer Masala",
    difficulty: "medium",
    servings: 2,
    ingredients: [
      { name: "Red chili powder", quantity: 1, unit: "tsp" },
      { name: "Fresh dahi", quantity: 100, unit: "g" }
    ],
    stages: [
      { name: "Bhunna masala", instruction: "Roast onions", expectedDurationSec: 600, heatLevel: "medium" }
    ]
  };

  const adapted = adaptRecipeForDna(recipe, dna, { targetServings: 4 });
  assert.ok(adapted.ingredients[0].adaptedQuantity > 2); // scaled 2x servings AND boosted for high spice tolerance
  assert.ok(adapted.stages[0].twinNudges.length > 0);

  const prediction = predictOutcomeForDna(recipe, dna);
  assert.ok(prediction.risks.some((r) => r.area === "dairy_curdling"));
  assert.ok(prediction.risks.some((r) => r.area === "rushed_bhunai"));
});

test("recipe rescue: dish-specific fixes and pantry prioritization", () => {
  const drySabziFix = diagnoseCookingProblem({
    problem: "namak",
    dishType: "dry_sabzi",
    pantryItems: ["besan", "lemon"]
  });
  assert.equal(drySabziFix.problemKey, "too_salty");
  assert.equal(drySabziFix.recommendedFixes[0].id, "dry_sabzi_balance");
  assert.equal(drySabziFix.recommendedFixes[0].pantryReady, true);

  const burntFix = diagnoseCookingProblem({
    problem: "",
    symptoms: "Bottom of the dal got scorched and smells burnt",
    dishType: "dal"
  });
  assert.equal(burntFix.problemKey, "burnt_bottom");
  assert.equal(burntFix.urgency, "critical");
  assert.ok(burntFix.immediateAction.includes("STOP STIRRING"));
});

test("personal cooking twin: reference pattern signature & cross-cook alignment comparison", () => {
  const refSession = { sessionId: "ses_dadi", title: "Dadi Dal Tadka" };
  const refStages = [
    { stageId: "s1", order: 1, name: "Bhunna", actualDurationSec: 400, expectedDurationSec: 360, heatLevel: "low", confirmedCues: ["oil_separation", "golden_brown"] },
    { stageId: "s2", order: 2, name: "Simmer", actualDurationSec: 300, expectedDurationSec: 300, heatLevel: "sim", confirmedCues: ["bubbling_simmer"] }
  ];
  const sig = buildReferencePatternSignature({ session: refSession, stages: refStages, frames: [] });
  assert.equal(sig.totalReferenceDurationSec, 700);
  assert.equal(sig.stageSignatures[0].keySensoryCues.length, 2);

  const referencePattern = { patternId: "pat_dadi", cookLabel: "Dadi", ...sig };

  // Learner cooks stage 1 much faster on high heat and misses oil_separation
  const comparison = compareSessionToReference({
    session: { sessionId: "ses_learner" },
    stages: [
      { stageId: "ls1", order: 1, name: "Bhunna", status: "completed", actualDurationSec: 200, heatLevel: "high", confirmedCues: ["golden_brown"] },
      { stageId: "ls2", order: 2, name: "Simmer", status: "in_progress", startedAt: new Date(Date.now() - 120000).toISOString(), heatLevel: "sim", confirmedCues: ["bubbling_simmer"] }
    ],
    frames: [],
    rescues: [{ sessionId: "ses_learner", problemKey: "burnt_bottom" }],
    referencePattern
  });

  assert.equal(comparison.aiModelUsed, false);
  assert.equal(comparison.stageComparisons[0].pacingVerdict, "too_fast");
  assert.deepEqual(comparison.stageComparisons[0].missingCues, ["oil_separation"]);
  assert.equal(comparison.stageComparisons[0].heatMatch, false);
  assert.ok(comparison.overallAlignmentScore < 85);
  assert.ok(comparison.nextGuidance.length >= 1);
});

test("evidence timeline: builds unified chronological event stream across stages, frames, and rescues", () => {
  const start = "2026-12-19T10:00:00.000Z";
  const timeline = buildEvidenceTimeline({
    session: {
      sessionId: "ses_tl",
      title: "Rajma Masala",
      status: "completed",
      startedAt: start,
      endedAt: "2026-12-19T10:15:00.000Z",
      actualDurationSec: 900
    },
    stages: [
      { stageId: "st1", order: 1, name: "Bhunna", status: "completed", heatLevel: "medium", startedAt: start, completedAt: "2026-12-19T10:08:00.000Z", expectedDurationSec: 420, actualDurationSec: 480 }
    ],
    frames: [
      { frameId: "f1", stageId: "st1", timestampSec: 300, caption: "Oil separating", visualCues: ["oil_separation"], cueEvaluation: { warnings: [] }, createdAt: "2026-12-19T10:05:00.000Z" }
    ],
    rescues: [
      { rescueId: "r1", sessionId: "ses_tl", stageId: "st1", problemKey: "too_salty", urgency: "medium", createdAt: "2026-12-19T10:10:00.000Z" }
    ]
  });

  assert.equal(timeline.aiVisionApplied, false);
  assert.equal(timeline.stats.totalFrames, 1);
  assert.equal(timeline.stats.totalRescues, 1);
  assert.equal(timeline.stats.progressPct, 100);
  const types = timeline.events.map((e) => e.type);
  assert.deepEqual(types, ["session_started", "stage_started", "evidence_frame", "stage_completed", "rescue_triggered", "session_completed"]);
});

test("aws lambda compatibility: /tmp paths, context.awsRequestId, strict CORS, NaN guard, and S3 DeleteObject SigV4", async () => {
  // Lambda env defaults local paths under /tmp and storageBackend=dynamodb
  const lambdaCfg = loadConfig({ AWS_LAMBDA_FUNCTION_NAME: "andaaz-se-api" });
  assert.equal(lambdaCfg.isLambda, true);
  assert.equal(lambdaCfg.storage.backend, "dynamodb");
  assert.ok(lambdaCfg.storage.localDataFile.startsWith("/tmp/"));
  assert.ok(lambdaCfg.storage.localStorageDir.startsWith("/tmp/"));

  // CloudWatch correlation via context.awsRequestId
  const req = normalizeEvent(
    { version: "2.0", rawPath: "/health", requestContext: { http: { method: "GET" } } },
    { awsRequestId: "cw-req-999" }
  );
  assert.equal(req.requestId, "cw-req-999");

  // Strict CORS allowlist omits Access-Control-Allow-Origin for unauthorized browser origins
  const allowed = corsHeaders("https://app.andaazse.in", "https://app.andaazse.in,https://admin.andaazse.in");
  assert.equal(allowed["Access-Control-Allow-Origin"], "https://app.andaazse.in");
  const rejected = corsHeaders("https://evil.example", "https://app.andaazse.in");
  assert.equal(rejected["Access-Control-Allow-Origin"], undefined);

  // NaN / Infinity safely marshalled to NULL instead of DynamoDB ValidationException
  const m = marshallItem({ pk: "k", sk: "s", badNum: Number.NaN, infNum: Infinity });
  assert.deepEqual(m.badNum, { NULL: true });
  assert.deepEqual(m.infNum, { NULL: true });

  // S3 DeleteObject signs valid AWS4-HMAC-SHA256 DELETE request
  let seen = null;
  await deleteS3Object({
    bucket: "andaazse7319",
    key: "users/u1/images/med_1.jpg",
    region: "us-east-1",
    accessKeyId: "AKIA_TEST",
    secretAccessKey: "SECRET_TEST",
    sessionToken: "TOK_TEST",
    fetchImpl: async (url, init) => {
      seen = { url, method: init.method, headers: init.headers };
      return { ok: true, status: 204 };
    }
  });
  assert.equal(seen.url, "https://andaazse7319.s3.us-east-1.amazonaws.com/users/u1/images/med_1.jpg");
  assert.equal(seen.method, "DELETE");
  assert.ok(seen.headers.authorization.startsWith("AWS4-HMAC-SHA256"));
  assert.equal(seen.headers["x-amz-security-token"], "TOK_TEST");
});
