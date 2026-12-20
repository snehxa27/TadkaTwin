# Andaaz Se — Security Audit Report

## Scope
Full code-level security review of all backend modules (`src/app.mjs`, `src/lib/*`, `src/db/*`, `src/aws/sigv4.mjs`, `src/modules/*`, `src/server.mjs`) with automated verification in [test/security.test.mjs](file:///Users/sneha/Desktop/andaaz-se-api/test/security.test.mjs).

---

## Vulnerabilities & Weaknesses Found and Fixed in Mission 2

| Severity | Finding | Location | Remediation Applied |
|---|---|---|---|
| **High** | **Cross-user resource linking in Media & Rescue:** Authenticated users could pass another user's `sessionId` or `recipeId` into `POST /media/upload-url` or `POST /rescue/diagnose`. | `src/modules/media.mjs`, `src/modules/recipeRescue.mjs` | Added explicit ownership checks against `SESSION#<id>` and `RECIPE#<id>`; returns `403 FORBIDDEN` on foreign IDs and `400` on nonexistent IDs. |
| **Medium** | **Timing-based user enumeration on login:** Unknown emails returned immediately without executing `scrypt`, creating a ~150 ms timing oracle vs valid emails. | `src/modules/auth.mjs`, `src/lib/auth.mjs` | Added `dummyPasswordVerify()` to equalize response time on unknown email lookups. |
| **Medium** | **Unauthenticated `GET /recipes?scope=mine` silent fallback:** Calling `scope=mine` without a token fell back to public recipes instead of rejecting. | `src/modules/recipes.mjs` | Explicitly throws `401 UNAUTHORIZED` when `scope=mine` without an authenticated user. |
| **Medium** | **Malformed percent-encoding crash (DoS/500):** Invalid path encoding (e.g., `/recipes/%E0%A4%A`) caused unhandled `URIError`. | `src/app.mjs` | Wrapped `decodeURIComponent` in `try/catch` returning `400 VALIDATION_ERROR`. |
| **Medium** | **Per-MIME size cap bypass on local uploads & purpose/MIME mismatch:** Local upload only checked the 25 MB global cap (allowing >10 MB images), and video MIME types could be attached to image-only purposes (`recipe_cover`). | `src/modules/media.mjs` | Enforced per-MIME `spec.maxBytes` on actual upload bytes and enforced `PURPOSE_KIND` compatibility. |
| **Medium** | **Stale IAM temporary credentials in warm Lambda containers:** Credentials captured once at module init could expire on warm reuse. | `src/db/dynamoStore.mjs`, `src/modules/media.mjs` | Resolved `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` dynamically from `process.env` per call when not explicitly injected. |
| **Low** | **Silent password trimming & missing `verifyPassword` hex-length guard:** Leading/trailing password whitespace was stripped silently; malformed short hex hashes could pass into `scrypt`. | `src/lib/validate.mjs`, `src/lib/auth.mjs`, `src/modules/auth.mjs` | Added `trim: false` for password validation (still rejecting whitespace-only passwords) and strict 128-hex-char check in `verifyPassword`. |
| **Low** | **Missing JWT `nbf` & size limit checks:** Oversized bearer strings or premature `nbf` tokens were not explicitly rejected early. | `src/lib/auth.mjs` | Added 4096-char max token length guard and `nbf` timestamp enforcement. |
| **Low** | **Post-completion stage mutation:** Completed/abandoned sessions still accepted stage additions/updates. | `src/modules/stages.mjs` | Added `assertSessionMutable()` blocking mutations on `completed`/`abandoned` sessions with `409 Conflict`. |

---

## Verified Security Controls

- **Password Cryptography:** `crypto.scrypt` with 16-byte CSPRNG salt and 64-byte key, compared with `crypto.timingSafeEqual`. Passwords never returned in API responses or logs.
- **JWT Security:** Strict `alg === "HS256"` and `typ === "JWT"` header verification (prevents `alg: none` and algorithm confusion), HMAC verified via `crypto.timingSafeEqual`, strict `type` separation (`access`, `refresh`, `signed_url`), fail-closed `500 AUTH_MISCONFIGURED` if `JWT_SECRET` is unset or `< 32` chars in production (checked before any DB writes).
- **Authorization & Isolation:** Verified cross-user `403 FORBIDDEN` enforcement across recipes, sessions, stages, frames, timelines, media, rescue feedback, custom Dadi Dictionary terms, and Cooking Twin reference patterns.
- **Injection & Prototype Pollution:** Recursive stripping of `__proto__`, `constructor`, `prototype` on all parsed JSON; control-character sanitization; path-traversal prevention via `path.resolve` prefix check on local storage; server-generated S3 keys (`users/{userId}/{kind}s/{mediaId}.{ext}`).
- **HTTP Hardening:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Request-Id`, configurable `CORS_ORIGIN`, `1 MB` JSON body cap (`413`), sliding-window rate limiter (`429` + `Retry-After`).
- **Error Handling & Logging:** Unhandled exceptions return generic `500 INTERNAL_ERROR` with `requestId` only—never stack traces, credentials, or internal database errors.

---

## Known Residual Risks & Production Recommendations

1. **In-memory rate limiting (`src/lib/rateLimit.mjs`):** Protects single-instance local servers and warm Lambda instances, but does not share state across concurrent Lambda invocations. **Action:** Configure API Gateway HTTP API (`andaaz-se-http-api`) route throttling (`ThrottlingBurstLimit` / `ThrottlingRateLimit`) in AWS.
2. **Stateless JWT revocation:** Access tokens (1h TTL) and refresh tokens (7d TTL) are stateless; there is no server-side logout blacklist yet. **Action:** If instant forced logout is required later, store a `tokenVersion` counter on `USER#<userId>` (`PROFILE`) and check it on `/auth/refresh` (and optionally `requireAuth`).
3. **S3 Direct Upload Content Verification:** Presigned S3 `PUT` URLs sign `Content-Type`, and clients should enforce size caps, though S3 presigned `PUT` alone does not enforce exact byte length without `Content-Length` signing or an S3 bucket policy/lifecycle rule. **Action:** Optionally add a lifecycle rule to expire unconfirmed uploads or sign `content-length` on upload prep.
4. **CORS Wildcard Default:** `.env.example` defaults `CORS_ORIGIN=*` for local development. **Action:** Set `CORS_ORIGIN=https://<your-frontend-domain>` in Lambda production environment variables.
