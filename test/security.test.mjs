import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createApp } from "../src/app.mjs";
import { loadConfig } from "../src/config.mjs";

function setup(overrides = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-sec-test-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "security-test-secret-with-more-than-32-chars!!",
    ...overrides
  });
  const app = createApp({ config, logger: { error: () => {} } });
  return { app, cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }) };
}

async function call(handler, { method = "GET", path: reqPath = "/", body = null, token = null, ip = "10.0.0.1" } = {}) {
  const res = await handler({
    version: "2.0",
    rawPath: reqPath,
    headers: {
      host: "localhost:3000",
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    requestContext: { http: { method, path: reqPath, sourceIp: ip } },
    body: body === null ? null : typeof body === "string" ? body : JSON.stringify(body)
  });
  return { status: res.statusCode, headers: res.headers, body: res.body ? JSON.parse(res.body) : null };
}

test("security: unauthenticated access to protected routes returns 401 and sets security headers", async () => {
  const { app, cleanup } = setup();
  try {
    const res = await call(app.handler, { method: "GET", path: "/sessions" });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, "UNAUTHORIZED");
    assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
    assert.equal(res.headers["X-Frame-Options"], "DENY");
    assert.equal(res.headers["Cache-Control"], "no-store");
  } finally {
    cleanup();
  }
});

test("security: cross-user ownership isolation across recipes, sessions, media, and rescue", async () => {
  const { app, cleanup } = setup();
  try {
    const u1 = await call(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: { email: "alice@example.com", password: "Password123!", name: "Alice" }
    });
    const u2 = await call(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: { email: "bob@example.com", password: "Password123!", name: "Bob" }
    });
    const t1 = u1.body.data.tokens.accessToken;
    const t2 = u2.body.data.tokens.accessToken;

    // Alice creates private recipe, session, media, rescue
    const rcp = await call(app.handler, {
      method: "POST",
      path: "/recipes",
      token: t1,
      body: {
        title: "Secret Family Halwa",
        visibility: "private",
        ingredients: [{ name: "Suji", quantity: 100, unit: "g" }],
        stages: [{ name: "Roast", instruction: "Roast suji in ghee" }]
      }
    });
    const recipeId = rcp.body.data.recipeId;

    const ses = await call(app.handler, {
      method: "POST",
      path: "/sessions",
      token: t1,
      body: { recipeId }
    });
    const sessionId = ses.body.data.sessionId;

    const med = await call(app.handler, {
      method: "POST",
      path: "/media/upload-url",
      token: t1,
      body: { mimeType: "image/png", sizeBytes: 1024 }
    });
    const mediaId = med.body.data.media.mediaId;

    const rsc = await call(app.handler, {
      method: "POST",
      path: "/rescue/diagnose",
      token: t1,
      body: { problem: "too_salty", dishType: "curry" }
    });
    const rescueId = rsc.body.data.rescueId;

    // Bob attempts unauthorized access to every one of Alice's resources -> all 403!
    assert.equal((await call(app.handler, { method: "GET", path: `/recipes/${recipeId}`, token: t2 })).status, 403);
    assert.equal((await call(app.handler, { method: "DELETE", path: `/recipes/${recipeId}`, token: t2 })).status, 403);
    assert.equal((await call(app.handler, { method: "GET", path: `/sessions/${sessionId}`, token: t2 })).status, 403);
    assert.equal((await call(app.handler, { method: "GET", path: `/sessions/${sessionId}/stages`, token: t2 })).status, 403);
    assert.equal((await call(app.handler, { method: "GET", path: `/media/${mediaId}`, token: t2 })).status, 403);
    assert.equal((await call(app.handler, {
      method: "POST",
      path: `/rescue/${rescueId}/feedback`,
      token: t2,
      body: { worked: false }
    })).status, 403);

    // Built-in Dadi term cannot be deleted
    assert.equal((await call(app.handler, { method: "DELETE", path: "/dadi-dictionary/dadi_bhunna", token: t1 })).status, 403);

    // Bob cannot attach his media or rescue event to Alice's session or recipe -> 403!
    assert.equal((await call(app.handler, {
      method: "POST",
      path: "/media/upload-url",
      token: t2,
      body: { mimeType: "image/jpeg", sizeBytes: 1024, sessionId }
    })).status, 403);
    assert.equal((await call(app.handler, {
      method: "POST",
      path: "/media/upload-url",
      token: t2,
      body: { mimeType: "image/jpeg", sizeBytes: 1024, recipeId }
    })).status, 403);
    assert.equal((await call(app.handler, {
      method: "POST",
      path: "/rescue/diagnose",
      token: t2,
      body: { problem: "too_salty", dishType: "curry", sessionId }
    })).status, 403);
    assert.equal((await call(app.handler, {
      method: "GET",
      path: `/sessions/${sessionId}/timeline`,
      token: t2
    })).status, 403);
  } finally {
    cleanup();
  }
});

test("security: malformed JSON, prototype pollution stripping, MIME check, and payload limit", async () => {
  const { app, cleanup } = setup({ MAX_JSON_BODY_BYTES: "256" });
  try {
    const badJson = await call(app.handler, { method: "POST", path: "/auth/login", body: "{not valid json" });
    assert.equal(badJson.status, 400);
    assert.equal(badJson.body.error.code, "VALIDATION_ERROR");

    const huge = await call(app.handler, {
      method: "POST",
      path: "/auth/login",
      body: JSON.stringify({ email: "a@b.com", password: "x".repeat(400) })
    });
    assert.equal(huge.status, 413);
    assert.equal(huge.body.error.code, "PAYLOAD_TOO_LARGE");

    // Prototype pollution payload must not pollute Object.prototype
    const reg = await call(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: '{"email":"proto@test.com","password":"Password123!","name":"Safe","__proto__":{"polluted":true}}'
    });
    assert.equal(reg.status, 201);
    assert.equal(({}).polluted, undefined);

    // Disallowed MIME type rejected
    const badMime = await call(app.handler, {
      method: "POST",
      path: "/media/upload-url",
      token: reg.body.data.tokens.accessToken,
      body: { mimeType: "application/x-msdownload", sizeBytes: 100 }
    });
    assert.equal(badMime.status, 400);
  } finally {
    cleanup();
  }
});

test("security: rate limiting returns 429 with Retry-After header", async () => {
  const { app, cleanup } = setup({ RATE_LIMIT_MAX_REQUESTS: "3", RATE_LIMIT_WINDOW_MS: "60000" });
  try {
    assert.equal((await call(app.handler, { path: "/health", ip: "192.0.2.55" })).status, 200);
    assert.equal((await call(app.handler, { path: "/health", ip: "192.0.2.55" })).status, 200);
    assert.equal((await call(app.handler, { path: "/health", ip: "192.0.2.55" })).status, 200);
    const blocked = await call(app.handler, { path: "/health", ip: "192.0.2.55" });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, "RATE_LIMIT_EXCEEDED");
    assert.ok(Number(blocked.headers["Retry-After"]) >= 1);
  } finally {
    cleanup();
  }
});

test("security: production mode refuses to issue tokens without JWT_SECRET and writes no user", async () => {
  const { app, cleanup } = setup({ NODE_ENV: "production", JWT_SECRET: "" });
  try {
    const res = await call(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: { email: "prod@example.com", password: "Password123!", name: "ProdUser" }
    });
    assert.equal(res.status, 500);
    assert.equal(res.body.error.code, "AUTH_MISCONFIGURED");
    // Ensure failed pre-check did not leave orphaned user record
    assert.equal(await app.store.getItem("EMAIL#prod@example.com", "PROFILE"), null);
  } finally {
    cleanup();
  }
});

test("security: unhandled internal errors do not leak sensitive internals or stack traces", async () => {
  const brokenStore = {
    backend: "broken",
    async getItem() { throw new Error("SENSITIVE_DB_SECRET_LEAK"); },
    async putItem() { throw new Error("SENSITIVE_DB_SECRET_LEAK"); },
    async queryByPk() { throw new Error("SENSITIVE_DB_SECRET_LEAK"); },
    async scanByEntityType() { throw new Error("SENSITIVE_DB_SECRET_LEAK"); }
  };
  const config = loadConfig({
    NODE_ENV: "test",
    JWT_SECRET: "internal-error-test-secret-more-than-32-chars!"
  });
  const app = createApp({ config, store: brokenStore, logger: { error: () => {} } });
  const res = await call(app.handler, {
    method: "POST",
    path: "/auth/login",
    body: { email: "a@b.com", password: "Password123!" }
  });
  assert.equal(res.status, 500);
  assert.equal(res.body.error.code, "INTERNAL_ERROR");
  assert.ok(!JSON.stringify(res.body).includes("SENSITIVE_DB_SECRET_LEAK"));
});

test("security: malformed URL encoding, unauthenticated scope=mine, password space preservation, and media purpose validation", async () => {
  const { app, cleanup } = setup();
  try {
    // Malformed percent encoding returns 400 (not 500 URIError)
    const badUri = await call(app.handler, { method: "GET", path: "/recipes/%E0%A4%A" });
    assert.equal(badUri.status, 400);
    assert.equal(badUri.body.error.code, "VALIDATION_ERROR");

    // Unauthenticated scope=mine returns 401 (never falls back to public)
    const unauthMine = await app.handler({
      version: "2.0",
      rawPath: "/recipes",
      queryStringParameters: { scope: "mine" },
      headers: { host: "localhost:3000" },
      requestContext: { http: { method: "GET", path: "/recipes", sourceIp: "10.0.0.2" } }
    });
    assert.equal(unauthMine.statusCode, 401);

    // Passwords with leading/trailing spaces are NOT silently trimmed
    const reg = await call(app.handler, {
      method: "POST",
      path: "/auth/register",
      body: { email: "spaces@example.com", password: "  MyPass123!  ", name: "SpaceUser" }
    });
    assert.equal(reg.status, 201);
    const trimmedLogin = await call(app.handler, {
      method: "POST",
      path: "/auth/login",
      body: { email: "spaces@example.com", password: "MyPass123!" }
    });
    assert.equal(trimmedLogin.status, 401);
    const exactLogin = await call(app.handler, {
      method: "POST",
      path: "/auth/login",
      body: { email: "spaces@example.com", password: "  MyPass123!  " }
    });
    assert.equal(exactLogin.status, 200);

    // Media purpose-to-kind mismatch rejected (video MIME for recipe_cover)
    const mismatch = await call(app.handler, {
      method: "POST",
      path: "/media/upload-url",
      token: exactLogin.body.data.tokens.accessToken,
      body: { mimeType: "video/mp4", sizeBytes: 5000, purpose: "recipe_cover" }
    });
    assert.equal(mismatch.status, 400);
  } finally {
    cleanup();
  }
});
