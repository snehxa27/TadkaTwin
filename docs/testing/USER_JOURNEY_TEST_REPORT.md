# Andaaz Se — User Journey Test Report

All four required end-to-end full-stack user journeys plus auth lifecycle and dual-server boot tests were implemented and executed in [frontend/test/fullstack-journeys.test.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/test/fullstack-journeys.test.mjs) (`npm run test:fullstack`).

**Result: 6 / 6 suites PASSED (0 failed, 0 skipped).**

---

## Journey A — Account, Onboarding & Full Recipe Lifecycle
- **Flow Tested:** `Register` -> `Login` -> `Onboarding (Profile + Cooking DNA)` -> `Create Recipe (Kanda Poha)` -> `View Recipe (Live Detail View Render)` -> `Edit Recipe` -> `Delete Recipe` -> `Verify 404`
- **Status:** **PASS**
- **Verified Assertions:**
  - Registration and login issue valid Bearer tokens persisted in `createAppStore()`.
  - Onboarding persists `kitchenRegion` (`PATCH /auth/me`) and palate seed (`PATCH /cooking-dna`).
  - Live-mode `renderRecipeDetailView` renders the created recipe title (`Meera's Kanda Poha`) and preserved family cue (`2 heaped steel vati`).
  - Editing updates title and servings; deleting returns `{ deleted: true }` and subsequent `GET /recipes/:id` rejects with `ApiError(404)`.

---

## Journey B — Live Cooking Session, Media Upload, Stages, Evidence & Timeline
- **Flow Tested:** `Select Recipe (Zanzanit Pithla)` -> `Start Session` -> `Add & Delete Custom Stage` -> `Prepare & Upload Binary JPEG` -> `Confirm & Retrieve Signed Download URL` -> `Track & Complete Stages` -> `Attach Evidence Frame + Speech Observation` -> `Render Live Evidence Timeline` -> `Complete Session`
- **Status:** **PASS**
- **Verified Assertions:**
  - Local dev upload fallback issues signed upload URL (`storageProvider: "local"`), accepts raw binary JPEG bytes via `PUT`, confirms metadata (`width`, `height`), and returns a signed download URL via `GET /media/:id`.
  - Evidence frame linked to `mediaId` + `stageId` and `speech_transcript` observation (`provenanceClass: "user_entered"`) appear in the rendered live Evidence Timeline HTML with provenance badges.
  - Session completion sets `cookingDnaUpdated: true`.

---

## Journey C — Cooking DNA, Reference Pattern & Cross-Cook Personal Cooking Twin
- **Flow Tested:** `Cook A (Sunita Aaji) calibrates Cooking DNA` -> `Completes Pithla Session` -> `Saves Public & Private Reference Patterns` -> `Cook B (Rohan) blocked on Private Pattern (403)` -> `Cook B cooks Pithla faster on high flame` -> `Compares Against Cook A's Public Reference Pattern` -> `Renders Flagship Cooking Twin Screen`
- **Status:** **PASS**
- **Verified Assertions:**
  - Cross-user privacy strictly enforced: Rohan receives `ApiError(403)` attempting to read Sunita Aaji's private Reference Pattern.
  - Cross-cook comparison flags `pacingVerdict: "too_fast"`, exact `missingCues: ["kaccha_pan_nikalna", "oil_separation"]`, `heatMatch: false`, and concrete `actionableNextSteps`.
  - Flagship `renderCookingTwinView` renders live-mode session & reference pattern selectors cleanly.

---

## Journey D — Dadi Dictionary, Gesture-to-Quantity & Recipe Rescue
- **Flow Tested:** `Lookup Marathi 'fodni' in Dadi Dictionary` -> `Create & Delete Custom Family Term` -> `Load Cached 12-Gesture Catalog` -> `Estimate 2 mutthi poha` -> `Diagnose too_thick Pithla` -> `Submit Feedback (worked: true)` -> `Render Live Rescue Screen`
- **Status:** **PASS**
- **Verified Assertions:**
  - `lookupDadiTerm("fodni")` resolves `dadi_tadka`; custom term create & owner delete succeed.
  - Second `listGestures()` call returns the exact cached catalog object (zero redundant network request).
  - Manual gesture estimate returns `visuallyDetected: false`, `unit: "g"`, and valid `uncertaintyRange`.
  - Recipe Rescue returns `hot_water_splash` with `whyItHelps` and `limitations`, records feedback, and renders history in `renderRescueView`.

---

## Authentication Lifecycle & S3 Presigned Media Check
- **Automatic Refresh on Expired Access Token:** Verified that injecting an expired `accessToken` with a valid `refreshToken` causes `api.getMe()` to transparently call `POST /auth/refresh`, replace the token in `store`, and succeed.
- **Expired Refresh Token Logout:** Verified that when both tokens are expired, `api.getMe()` throws `ApiError(401)` and immediately sets `store.isAuthenticated() === false` (never fakes success).
- **AWS S3 Presigned Video Prep:** Verified `api.prepareVideo()` in `mode: "aws"` against `STORAGE_BACKEND=dynamodb` produces a valid SigV4 URL for `https://andaazse7319.s3.us-east-1.amazonaws.com/users/...` (note: live upload to AWS S3 is NOT executed until AWS deployment).
