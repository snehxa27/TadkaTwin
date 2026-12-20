# Andaaz Se — Hackathon Submission Checklist

**Audit Date:** 2026-12-20  
**Frozen Candidate:** `v4.1_grounded` (`VISION_PROMPT_PROFILE=v4` fallback preserved)  
**Status:** **READY FOR SUBMISSION**

---

## 1. Frozen Release, Tests & Build Health
- [x] `v4.1_grounded` frozen as default vision candidate; `v4_grounded` preserved as zero-code-change fallback (`VISION_PROMPT_PROFILE=v4`).
- [x] Full automated suite passes: **`npm test` → 67 / 67 PASSED** (`0` failed, `0` skipped).
- [x] API route parity verified: **79 / 79 routes** match [API_DOCUMENTATION.md](file:///Users/sneha/Desktop/andaaz-se-api/API_DOCUMENTATION.md), and live AWS API Gateway serves all 79 routes.
- [x] Zero external npm dependencies (`₹0` paid APIs, `₹0` extra cloud resources).
- [x] Demo-breaking AWS worker STS expiry fixed: [video-worker.mjs](file:///Users/sneha/Desktop/andaaz-se-api/scripts/video-worker.mjs) proactively refreshes temporary STS tokens every 11 min and recovers reactively on expiry; refuses accidental local fallback in `STORAGE_BACKEND=dynamodb` mode.
- [x] Stale-job recovery, concurrent frame/thumbnail uploads, live heartbeats, and partial frame reuse implemented and regression-tested.
- [x] Lambda package rebuilt & cold-start verified: [dist/andaaz-se-api.zip](file:///Users/sneha/Desktop/andaaz-se-api/dist/andaaz-se-api.zip) (`35` files, `122.75 KB`, **not deployed** awaiting explicit approval).

## 2. Verified End-to-End Workflow & AWS Mode
- [x] User registration, login, JWT auto-refresh, and cross-user isolation (`test/security.test.mjs`, `frontend/test/fullstack-journeys.test.mjs`).
- [x] Direct browser-to-S3 video upload (`andaazse7319`) and DynamoDB job creation (`AndaazSeData`).
- [x] Live AWS-backed Qwen 3.5:2B vision analysis (`aijob_8b9d3a9d63cf4c`, `4/4` frames, `0` hard FPs, `0` certainty violations, signed S3 `GET` `200 OK`).
- [x] Frame-linked evidence, Confirm / Correct / Reject, Recipe Draft generation (excluding rejected/unverified/text-only items), recipe save & retrieval, and Personal Cooking Twin comparison.
- [x] Frontend defaults cleanly to **AWS API mode** (`DEFAULT_BACKEND_MODE: "aws"`) with zero silent fallback to local storage.
- [x] Reusable 15-frame ground-truth benchmark ([bread-puff-ground-truth.json](file:///Users/sneha/Desktop/andaaz-se-api/test/fixtures/bread-puff-ground-truth.json) + [eval-vision-dataset.mjs](file:///Users/sneha/Desktop/andaaz-se-api/scripts/eval-vision-dataset.mjs)): `v4.1_grounded` measured `88.9%` precision, `69.6%` recall, `0.781` F1, `100%` utensil precision (`75%` recall), and `100%` stage accuracy (`6/6`).

## 3. Submission Documentation Ready
- [x] [README.md](file:///Users/sneha/Desktop/andaaz-se-api/README.md) — Overview, Problem/Solution, Mermaid Architecture, AWS Services, AI/ML Methodology, Measured Benchmarks, Setup.
- [x] [DEMO_SCRIPT.md](file:///Users/sneha/Desktop/andaaz-se-api/DEMO_SCRIPT.md) — 5-minute timed hackathon demonstration script.
- [x] [KNOWN_LIMITATIONS.md](file:///Users/sneha/Desktop/andaaz-se-api/KNOWN_LIMITATIONS.md) — Honest AI, cloud, and scope boundaries.
- [x] [AWS_DEPLOYMENT_READINESS_REPORT.md](file:///Users/sneha/Desktop/andaaz-se-api/AWS_DEPLOYMENT_READINESS_REPORT.md) — Controlled Lambda deploy & rollback commands.

## 4. Pending Approval Item (Explicit User Gate)
- [ ] **Optional before live judging:** Deploy [dist/andaaz-se-api.zip](file:///Users/sneha/Desktop/andaaz-se-api/dist/andaaz-se-api.zip) to existing Lambda `andaaz-se-api` so live AWS Lambda also runs server-side stale-job recovery and `?lightweight=1` polling (currently the live Lambda already runs all 79 routes, and the local worker + frontend already handle `v4.1_grounded` & `textEvidence` display cleanly).
