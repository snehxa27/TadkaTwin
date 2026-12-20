// Post-deploy smoke test for Andaaz Se on AWS API Gateway (`andaaz-se-http-api`).
// Usage (read-only by default — zero DB/S3 writes):
//   API_URL=https://<api-id>.execute-api.us-east-1.amazonaws.com node scripts/aws/aws-smoke-test.mjs
// Optional authenticated write+cleanup test (only run when ready to test DynamoDB & S3 presign):
//   API_URL=https://<api-id>.execute-api.us-east-1.amazonaws.com node scripts/aws/aws-smoke-test.mjs --full

import assert from "node:assert/strict";

const rawUrl = process.env.API_URL || "";
const fullMode = process.argv.includes("--full");

if (!rawUrl || !/^https?:\/\//.test(rawUrl)) {
  console.error("Error: Set API_URL (e.g. API_URL=https://<api-id>.execute-api.us-east-1.amazonaws.com)");
  process.exit(1);
}

const baseUrl = rawUrl.replace(/\/+$/, "");

async function req(method, reqPath, { token = null, body = null } = {}) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function run() {
  const passed = [];

  // 1. Preserved original root endpoint
  const root = await req("GET", "/");
  assert.equal(root.status, 200, `GET / returned ${root.status}`);
  assert.equal(root.json?.message, "Andaaz Se API is running!");
  passed.push("GET /");

  // 2. Health check & AWS resource verification
  const health = await req("GET", "/health");
  assert.equal(health.status, 200, `GET /health returned ${health.status}`);
  assert.equal(health.json?.data?.status, "ok");
  assert.equal(health.json?.data?.infrastructure?.dynamoTable, "AndaazSeData");
  assert.equal(health.json?.data?.infrastructure?.s3Bucket, "andaazse7319");
  assert.deepEqual(health.json?.data?.infrastructure?.keySchema, { partitionKey: "pk", sortKey: "sk" });
  passed.push("GET /health");

  // 3. Public read-only endpoints (zero DynamoDB writes)
  const recipes = await req("GET", "/recipes");
  assert.equal(recipes.status, 200, `GET /recipes returned ${recipes.status}`);
  passed.push("GET /recipes");

  const dadi = await req("GET", "/dadi-dictionary/lookup?q=fodni");
  assert.equal(dadi.status, 200);
  assert.equal(dadi.json?.data?.bestMatch?.termId, "dadi_tadka");
  passed.push("GET /dadi-dictionary/lookup");

  const gestures = await req("GET", "/intelligence/gestures");
  assert.equal(gestures.status, 200);
  passed.push("GET /intelligence/gestures");

  const stageModels = await req("GET", "/intelligence/stage-models");
  assert.equal(stageModels.status, 200);
  passed.push("GET /intelligence/stage-models");

  const rescueProblems = await req("GET", "/rescue/problems");
  assert.equal(rescueProblems.status, 200);
  passed.push("GET /rescue/problems");

  // 4. Auth guard check (protected route must reject unauthenticated callers with 401)
  const unauth = await req("GET", "/sessions");
  assert.equal(unauth.status, 401, `Expected 401 on GET /sessions, got ${unauth.status}`);
  passed.push("GET /sessions (401 guard)");

  // 5. CORS preflight check
  const cors = await req("OPTIONS", "/recipes");
  assert.equal(cors.status, 204);
  passed.push("OPTIONS /recipes");

  // Optional --full mode: exercises DynamoDB write/read/delete + S3 presigned URL generation
  if (fullMode) {
    const email = `smoke_${Date.now()}@andaazse.test`;
    const reg = await req("POST", "/auth/register", {
      body: { email, password: "SmokeTestPassword!123", name: "SmokeTester" }
    });
    assert.equal(reg.status, 201, `Register failed: ${reg.text}`);
    const token = reg.json.data.tokens.accessToken;
    passed.push("POST /auth/register");

    const created = await req("POST", "/recipes", {
      token,
      body: {
        title: "Smoke Test Kanda Poha",
        cuisine: "Maharashtrian",
        dishType: "snack",
        servings: 2,
        ingredients: [{ name: "Poha", quantity: 100, unit: "g", andaazUnit: "2 mutthi" }],
        stages: [{ name: "Fodni", instruction: "Splutter mustard seeds", expectedDurationSec: 120 }]
      }
    });
    assert.equal(created.status, 201, `Create recipe failed: ${created.text}`);
    const recipeId = created.json.data.recipeId;
    passed.push("POST /recipes");

    const fetched = await req("GET", `/recipes/${recipeId}?servings=4`, { token });
    assert.equal(fetched.status, 200);
    assert.equal(fetched.json.data.ingredients[0].quantity, 200);
    passed.push("GET /recipes/:id?servings=4");

    const mediaPrep = await req("POST", "/media/prepare-image", {
      token,
      body: { mimeType: "image/jpeg", sizeBytes: 1024, purpose: "recipe_cover", recipeId }
    });
    assert.equal(mediaPrep.status, 201);
    assert.equal(mediaPrep.json.data.upload.storageProvider, "s3");
    assert.ok(mediaPrep.json.data.upload.url.includes("andaazse7319.s3.us-east-1.amazonaws.com"));
    passed.push("POST /media/prepare-image (S3 SigV4)");

    // Cleanup temporary smoke-test records
    assert.equal((await req("DELETE", `/media/${mediaPrep.json.data.media.mediaId}`, { token })).status, 200);
    assert.equal((await req("DELETE", `/recipes/${recipeId}`, { token })).status, 200);
    passed.push("DELETE cleanup (media + recipe)");
  }

  console.log(JSON.stringify({
    success: true,
    target: baseUrl,
    mode: fullMode ? "full" : "read-only",
    checksPassed: passed.length,
    checks: passed
  }, null, 2));
}

run().catch((err) => {
  console.error("Smoke test failed:", err.message);
  process.exit(1);
});
