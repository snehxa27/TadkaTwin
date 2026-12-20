# Andaaz Se — Final Regression Report (Amazon Winter Hacks Release)

**Release Audit Date:** 2026-12-19  
**Budget Spent:** ₹0  
**Live AWS Mutations:** None (read-only live `/health` check only)

---

## 1. Automated Test Suite (`npm test`)

- **Result:** **61 / 61 PASSED** (`0` failed, `0` skipped, `2.60s`)
- **API Documentation Parity:** **79 / 79** routes in [src/app.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/app.mjs) match [API_DOCUMENTATION.md](file:///Users/sneha/Desktop/andaaz-se-api/API_DOCUMENTATION.md) 100%.

| Suite | Result | Verified Scope |
|---|---|---|
| `test/unit.test.mjs` | 14 / 14 PASS | Auth scrypt/JWT, SigV4, DynamoDB adapter, SQLite WAL localStore + legacy JSON migration + 2-process concurrency, Gestures, DNA, Twin, Lambda compatibility |
| `test/api.test.mjs` | 5 / 5 PASS | All 12 backend domains, stage conflicts, S3 presign, timeline, cross-cook Twin |
| `test/e2e.test.mjs` | 3 / 3 PASS | 20-step Maharashtrian journey (Poha/Pithla/Bhakri), restart persistence, reliability/concurrency, 79-route doc parity |
| `test/intelligence.test.mjs` | 7 / 7 PASS | Gesture v2, Stage Recognition, Multimodal conflicts, Twin v2, **Twin MVP (matching techniques, sequence, evidence-only proportions, transparent formula)**, Rescue v2 |
| `test/security.test.mjs` | 7 / 7 PASS | 401/403 isolation, prototype pollution, MIME/size limits, rate limit 429, prod JWT secret guard |
| `test/videoProcessing.test.mjs` | 3 / 3 PASS | Frame extraction, aHash dedupe, Evidence Timeline linkage, corrupted file guards |
| `test/videoAnalysis.test.mjs` | 6 / 6 PASS | Vision schema, truncation (`AI_OUTPUT_TRUNCATED`) & incomplete JSON (`AI_INCOMPLETE_OUTPUT`), human verification, **evidence-backed recipe draft & save** |
| `frontend/test/frontend.test.mjs` | 10 / 10 PASS | 5-section navigation, Demo/Local/AWS modes, polling lifecycle disposal, provenance badges, honest upload & health checks |
| `frontend/test/fullstack-journeys.test.mjs` | 6 / 6 PASS | Journeys A–D, JWT auto-refresh, S3 presigned flow, dual-server startup/shutdown |

---

## 2. Final End-to-End Release Verification (`23 / 23 PASSED`)

Executed cleanly against live local SQLite backend (`:3472`), live frontend (`:5192`), real local Ollama `qwen3.5:2b`, real Google Chrome (Desktop `1440×900` + Mobile `390×844`), and read-only live AWS `/health`:

| Check Category | Verified Result |
|---|---|
| **Live AWS Health (Read-Only)** | `GET https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com/health` → **`200 OK`** (`storageBackend: "dynamodb"`, `AndaazSeData`, `andaazse7319`) |
| **Video Upload & Frame Extraction** | Real **7.95 MB** momo chutney video uploaded → **`11` frames** extracted via `macos_avfoundation` |
| **Real `qwen3.5:2b` Vision Inference** | **`2 / 2`** sampled frames analyzed (`0` truncations, `12` real observations in `71.8s`); full 6-frame benchmark previously confirmed **`6 / 6`** frames (`0` truncations, `36` obs, `2.3 GB` 100% GPU) |
| **Observation Verification & Recipe Draft** | Confirmed, corrected (`steamed momos`), and rejected real detections → generated draft with **zero invented quantities** → saved `Aaji's Verified Momo Chutney` (`rcp_e79fa7767c3046`) with `sourceVideo` & provenance |
| **Personal Cooking Twin Comparison** | Saved Reference Pattern carrying Mission 17 `recipeProvenance` → cross-cook comparison (`Meera` vs `Sunita Aaji`) verified with `deterministicEngine: true`, `aiModelUsed: false`, exact weighted formula, and coaching guidance |
| **Desktop Navigation (`1440×900`)** | All **8** routes (`#/home`, `#/recipes`, `#/recipes/:id`, `#/sessions`, `#/media/video`, `#/twin`, `#/help`, `#/settings`) rendered cleanly with **`0px` horizontal overflow** |
| **Mobile Navigation (`390×844`)** | All **5** key mobile routes (`#/home`, `#/recipes/:id`, `#/media/video`, `#/twin`, `#/help`) rendered cleanly with **`0px` horizontal overflow** |
| **Browser Stability & Data Safety** | **`0`** browser console errors, **`0`** uncaught page errors, SQLite WAL multi-process concurrent writes verified (`0` lost writes), polling cleanup on route leave verified (`0` leaked polls) |

---

## 3. Lambda Package Cold-Start Check (`npm run package:lambda`)

- **Artifact:** `dist/andaaz-se-api.zip` (`35` files, `112.32 KB` compressed, SHA-256 `9b16c3fa5693ec90ff7a1e5f97d626753fe446c30c18dc871fa06ce2a2bf0931`)
- **Cold-Start Verification:** **PASSED** (`GET /` → `200`, `GET /health` → `storageBackend: "dynamodb"`, `pk`/`sk` verified, lazy `node:sqlite` safe on Lambda).

---

## 4. Verified Screenshot Evidence Gallery

- **Stability & Polling Fix:** [15-polling-preserved-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/15-m16-polling-preserved-desktop.png), [16-mobile-regression.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/16-m16-mobile-regression.png)
- **Evidence-Backed Recipe Intelligence:** [17-verified-observations](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/17-m17-verified-observations-desktop.png), [18-recipe-draft-review](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/18-m17-recipe-draft-review-desktop.png), [19-saved-recipe-detail](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/19-m17-saved-recipe-detail-desktop.png), [20-my-recipes](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/20-m17-my-recipes-desktop.png), [21-mobile-detail](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/21-m17-recipe-detail-mobile.png)
- **Personal Cooking Twin MVP:** [22-reference-pattern](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/22-m18-reference-pattern-desktop.png), [23-twin-profiles-score](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/23-m18-twin-comparison-top-desktop.png), [24-twin-details-guidance](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/24-m18-twin-comparison-details-desktop.png), [25-twin-mobile](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/25-m18-twin-comparison-mobile.png)
