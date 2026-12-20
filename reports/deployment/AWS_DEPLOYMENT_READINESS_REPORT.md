# Andaaz Se — AWS Route Parity & Deployment Readiness Report

**Date:** 2026-12-19  
**Mode:** Strictly Read-Only Audit (NO AWS deployment, NO Lambda/API Gateway/IAM/DynamoDB/S3 changes made)

---

## 1. Live AWS Infrastructure Snapshot (Verified Read-Only)

- **API Gateway (`andaaz-se-http-api`, ID `9e4nm2z6p8`, `us-east-1`):**
  - URL: `https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com`
  - Existing routes: `GET /health`, `GET /recipes`, `POST /recipes`, `ANY /andaaz-se-api`, and **`$default` → `integrations/13y3s9u`** (so NO API Gateway changes are required when deploying the new Lambda ZIP).
- **Lambda (`andaaz-se-api`, `us-east-1`):**
  - Runtime: `nodejs26.x`, Handler: `index.handler`, Memory: `256 MB`, Timeout: `15s`
  - Currently deployed code: `76,976 bytes` (`75.17 KB`, Mission 13 build, `LastModified: 2026-12-19T12:36:08Z`)
  - Environment keys already configured: `NODE_ENV`, `STORAGE_BACKEND`, `DYNAMODB_TABLE`, `DDB_PK_ATTR`, `DDB_SK_ATTR`, `S3_BUCKET`, `JWT_SECRET`, `CORS_ORIGIN`, `MEDIA_PRESIGN_TTL_SECONDS`, `RATE_LIMIT_MAX_REQUESTS`.

---

## 2. Live Route Parity Audit (Local 78 Routes vs. Live AWS 67 Routes)

Live HTTPS read-only probes against `https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com` confirmed:

### Preserved Working Core Endpoints (Live AWS = 200 OK)
- `GET /` → `HTTP 200 (OK)`
- `GET /health` → `HTTP 200 (ok)`
- `GET /recipes` → `HTTP 200 (OK)`
- `GET /dadi-dictionary` → `HTTP 200 (OK)`
- `GET /intelligence/gestures` → `HTTP 200 (OK)`
- `GET /intelligence/stage-models` → `HTTP 200 (OK)`
- `GET /rescue/problems` → `HTTP 200 (OK)`
- Plus all 60 other Mission 13 auth, recipe, session, stage, timeline, media, DNA, Twin, and rescue routes (total **67 routes live**).

### Missing Routes on Live AWS (11 Local Routes Not Yet Deployed)

| # | Method & Path | Live AWS Probe Result | Purpose |
|---|---|---|---|
| 1 | `GET /media/local-asset` | `HTTP 401` (misrouted to `/media/:mediaId`) | Local signed asset download |
| 2 | `POST /media/:mediaId/process` | `HTTP 404 (NOT_FOUND)` | Queue/run video frame extraction |
| 3 | `GET /media/:mediaId/frames` | `HTTP 404 (NOT_FOUND)` | List extracted video frames + thumbnails |
| 4 | `GET /video-jobs` | `HTTP 404 (NOT_FOUND)` | List user's frame extraction history |
| 5 | `GET /video-jobs/:jobId` | `HTTP 404 (NOT_FOUND)` | Poll frame extraction job status |
| 6 | `GET /ai/providers` | `HTTP 404 (NOT_FOUND)` | Inspect available vision & speech engines |
| 7 | `POST /media/:mediaId/analyze` | `HTTP 404 (NOT_FOUND)` | Enqueue AI vision analysis job |
| 8 | `GET /media/:mediaId/analysis` | `HTTP 404 (NOT_FOUND)` | Fetch AI detections, summary & provenance |
| 9 | `PATCH /media/:mediaId/observations/:observationId` | `HTTP 404 (NOT_FOUND)` | Confirm / Correct / Reject AI observation |
| 10 | `GET /ai-jobs` | `HTTP 404 (NOT_FOUND)` | List user's AI analysis history |
| 11 | `GET /ai-jobs/:jobId` | `HTTP 404 (NOT_FOUND)` | Poll AI analysis job progress |

---

## 3. Ready Deployment Artifact (Verified Locally)

- **Artifact:** `dist/andaaz-se-api.zip`
- **Contents:** `34` files, `103.62 KB` compressed (`351.82 KB` uncompressed)
- **SHA-256:** `3cb6a53e45e52f225e79643ffa0f6e567065200fd3c980b915c16f5555a104de`
- **Cold-start verification:** Passed (`GET /` → `200`, `GET /health` → `storageBackend: "dynamodb"`, `pk`/`sk` verified)
- **Runtime Safety:** `node:sqlite` is lazy-loaded only when `STORAGE_BACKEND=local`, so DynamoDB Lambda execution has zero dependency on SQLite and remains compatible with both Node 20 and `nodejs26.x`.
- **Heavy Processing Boundary:** On Lambda (`256 MB` / `15s`), `POST /media/:id/process` and `POST /media/:id/analyze` enqueue into DynamoDB (`VIDEO_QUEUE` / `AI_ANALYSIS_QUEUE`) and return `202 Accepted` in `< 200 ms`, keeping heavy extraction and `qwen3.5:2b` inference safely in the ₹0 local worker (`STORAGE_BACKEND=dynamodb AWS_PROFILE=andaaz-se-api npm run worker:video`).

---

## 4. Exact Approval-Gated Deploy & Rollback Commands

**Deploy (run ONLY when you approve live AWS update):**
```bash
aws lambda update-function-code \
  --function-name andaaz-se-api \
  --zip-file fileb://dist/andaaz-se-api.zip \
  --region us-east-1 \
  --profile andaaz-se-api \
  --publish
```

**Verify immediately after deploy:**
```bash
curl -sS https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com/health
curl -sS https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com/ai/providers
```

**Rollback (instant revert to Mission 13 Version 1 if needed):**
```bash
# Re-upload saved Mission 13 ZIP or route alias back to Version 1
aws lambda list-versions-by-function --function-name andaaz-se-api --region us-east-1 --profile andaaz-se-api
```

**Reminder Before Public Launch:** Once you host `frontend/` on a public HTTPS domain (e.g., S3 + CloudFront, Cloudflare Pages, or Vercel free tier), add that exact origin URL to `CORS_ORIGIN` on Lambda and API Gateway CORS configuration.
