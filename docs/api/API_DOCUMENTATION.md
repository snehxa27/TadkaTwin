# Andaaz Se — API Documentation

- **Local Base URL:** `http://127.0.0.1:3000`
- **AWS Base URL:** API Gateway HTTP API (`andaaz-se-http-api`, payload v2.0; stage prefixes such as `/prod` are stripped automatically)
- **Authentication:** `Authorization: Bearer <accessToken>`
- **Response Envelope:**
  - Success: `{ "success": true, "data": { ... } }` (except preserved `GET /`)
  - Error: `{ "success": false, "error": { "code": "...", "message": "...", "details?": [...], "requestId": "..." } }`

---

## 0. Root & Health

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/` | Public | Preserved root check: `{ success: true, message: "Andaaz Se API is running!", project: "Andaaz Se", version: "1.0.0" }`. |
| `GET` | `/health` | Public | Returns runtime status, storage backend, and configured AWS resources including DynamoDB `keySchema: { partitionKey: "pk", sortKey: "sk" }`. |

---

## 1. Authentication & Profile (`/auth`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/auth/register` | Public | Register cook (`email`, `password` >= 8 chars exact/untrimmed, `name`, optional `kitchenRegion`, `handSize`: `small`/`medium`/`large`). |
| `POST` | `/auth/login` | Public | Login with `{ email, password }` (timing-equalized on unknown email). Returns `{ user, tokens }`. |
| `POST` | `/auth/refresh` | Public | Exchange `{ refreshToken }` for fresh access & refresh tokens. |
| `GET` | `/auth/me` | Bearer | Current cook profile. |
| `PATCH` | `/auth/me` | Bearer | Update `name`, `kitchenRegion`, or `handSize`. |

---

## 2. Recipe Management (`/recipes`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/recipes` | Optional (`401` if `scope=mine` without auth) | List/search recipes. Query: `scope=mine|public`, `q`, `ingredient`, `cuisine`, `dishType`, `difficulty`, `tag`, `limit`, `offset`. |
| `POST` | `/recipes` | Bearer | Create recipe (`title`, `ingredients[]` with optional `andaazUnit` & `familyMeasurement`, `stages[]` with `sensoryCues[]` & `dadiTip`, `servings`, `visibility`, `lineage`, `tags`). |
| `GET` | `/recipes/:recipeId` | Optional | Get recipe (`403` if private to another user). Supports `?servings=N` scaling. |
| `POST` | `/recipes/:recipeId/scale` | Optional | Scale recipe quantities via `{ servings: N }` while preserving `familyMeasurement` / `andaazUnit` cues. |
| `PUT` / `PATCH` | `/recipes/:recipeId` | Bearer (Owner) | Update recipe fields, ingredients, or stages. |
| `DELETE` | `/recipes/:recipeId` | Bearer (Owner) | Delete recipe. |

---

## 3. Cooking Sessions (`/sessions`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/sessions` | Bearer | List user's sessions (`status`, `limit`, `offset`). |
| `POST` | `/sessions` | Bearer | Start session from `recipeId` or freestyle `title`. Auto-initializes ordered stages. |
| `GET` | `/sessions/:sessionId` | Bearer (Owner) | Session details with `progressPct`, `stages[]`, and `frames[]`. |
| `PATCH` | `/sessions/:sessionId` | Bearer (Owner) | Update notes, servings, `ratings` (1–5), or `deviations[]`. |
| `POST` | `/sessions/:sessionId/pause` | Bearer (Owner) | Pause `active` session. |
| `POST` | `/sessions/:sessionId/resume` | Bearer (Owner) | Resume `paused` session. |
| `POST` | `/sessions/:sessionId/complete` | Bearer (Owner) | Complete (`completed` or `abandoned`) and auto-recompute **Cooking DNA**. |
| `DELETE` | `/sessions/:sessionId` | Bearer (Owner) | Delete session, stages, and frames. |

---

## 4. Cooking Stage Tracking (`/sessions/:sessionId/stages`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/sessions/:sessionId/stages` | Bearer (Owner) | List stages with `progressPct`, `totalExpectedSec`, `totalActualSec`. |
| `POST` | `/sessions/:sessionId/stages` | Bearer (Owner) | Append custom stage (`409` if session is completed/abandoned). |
| `PATCH` | `/sessions/:sessionId/stages/:stageId` | Bearer (Owner) | Transition status (`pending` -> `in_progress` -> `completed`/`skipped`/`rescued`), record `heatLevel`, `confirmedCues[]`, `actualDurationSec`; auto-advances next pending stage (`409` on invalid transition or completed session). |
| `DELETE` | `/sessions/:sessionId/stages/:stageId` | Bearer (Owner) | Delete a `pending` stage (`409` if active/completed). |

---

## 5. Evidence Frames, Multimodal Observations & Timeline (`/sessions/:sessionId/frames`, `/observations`, `/timeline`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/sessions/:sessionId/timeline` | Bearer (Owner) | Unified chronological **Evidence Timeline** merging session start, stage transitions, evidence frames, multimodal observations, conflicts, provenance summary, linked rescues, and completion. |
| `POST` | `/sessions/:sessionId/observations` | Bearer (Owner) | Record a multimodal observation (`modality`: `speech_transcript`, `video_frame`, `image_observation`, `utensil_gesture`, `ingredient_measurement`, `stage_timestamp`; `provenanceClass`: `observed_fact`, `user_entered`, `model_prediction`; `source`, `evidenceQuality`, `payload`). |
| `GET` | `/sessions/:sessionId/observations` | Bearer (Owner) | List session observations (`modality`, `provenanceClass`, `stageId`) with `provenanceSummary` and automatic cross-modality `conflicts[]`. |
| `GET` | `/sessions/:sessionId/frames` | Bearer (Owner) | List frames chronologically (optional `?stageId=`). |
| `POST` | `/sessions/:sessionId/frames` | Bearer (Owner) | Attach frame (`mediaId?`, `stageId?`, `timestampSec`, `caption`, `visualCues[]`, `captureSource`). Returns deterministic `cueEvaluation` (`aiVisionApplied: false`). |
| `PATCH` | `/sessions/:sessionId/frames/:frameId` | Bearer (Owner) | Update caption, stage, or visual cues and re-evaluate. |
| `DELETE` | `/sessions/:sessionId/frames/:frameId` | Bearer (Owner) | Delete frame. |

---

## 6. Video & Image Uploads (`/media`)

- **Images:** `image/jpeg`, `image/png`, `image/webp` — max `10 MB` — purposes: `recipe_cover`, `evidence_frame`, `rescue_photo`
- **Videos:** `video/mp4`, `video/quicktime`, `video/webm` — max `25 MB` — purposes: `cooking_video`, `gesture_clip`

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/media/upload-url` | Bearer | Prepare signed upload URL for any allowed image or video (`mimeType`, `sizeBytes`, optional `fileName`, `sessionId`, `recipeId`, `purpose`). Validates ownership of `sessionId`/`recipeId` and purpose-to-MIME match. |
| `POST` | `/media/prepare-image` | Bearer | Dedicated image upload prep (rejects non-image MIME types). |
| `POST` | `/media/prepare-video` | Bearer | Dedicated video upload prep (rejects non-video MIME types). |
| `POST` | `/media/:mediaId/confirm` | Bearer (Owner) | Confirm upload completion with optional `etag`, `durationSec`, `width`, `height`. |
| `GET` | `/media` | Bearer | List user's media (`kind`, `sessionId`, `limit`, `offset`). |
| `GET` | `/media/:mediaId` | Bearer (Owner) | Metadata + signed `GET` download URL (S3 SigV4 in AWS mode, signed local URL in local mode). |
| `DELETE` | `/media/:mediaId` | Bearer (Owner) | Delete media record (and local file in local mode). |
| `PUT` | `/media/local-upload/:mediaId?token=...` | Signed Token | Local dev raw binary upload endpoint (enforces MIME & per-type size cap). |
| `GET` | `/media/local-download/:mediaId?token=...` | Signed Token | Local dev raw binary download endpoint. |
| `GET` | `/media/local-asset?token=...` | Signed Token | Local dev signed frame/thumbnail JPEG download endpoint (private per-user scoped). |
| `POST` | `/media/:mediaId/process` | Bearer (Owner) | Enqueue (or reuse idempotently) video frame extraction (`intervalSec`, `maxFrames`, `dedupeThreshold`, `force`, `mode`). Keeps Lambda fast by queuing for out-of-band worker. |
| `GET` | `/media/:mediaId/frames` | Bearer (Owner) | List extracted timestamped frames for a video with signed preview and thumbnail URLs (`aiVisionApplied: false`). |
| `GET` | `/video-jobs` | Bearer | List user's video processing job history (`mediaId`, `status`, `limit`, `offset`) and local engine availability. |
| `GET` | `/video-jobs/:jobId` | Bearer (Owner) | Get full processing job status, stats, errors, and extracted timestamped frames with signed preview URLs. |
| `GET` | `/ai/providers` | Public | Inspect available AI vision providers (`nemotron_omni`, `ollama_vlm`), speech ASR (`whisper.cpp`) status, and documented limitations. |
| `POST` | `/media/:mediaId/analyze` | Bearer (Owner) | Queue or run real multimodal AI vision analysis (`provider`, `maxFramesToAnalyze`, `force`, `mode`) on extracted video frames. Idempotent unless `force: true`. |
| `GET` | `/media/:mediaId/analysis` | Bearer (Owner) | Return structured AI detections (`ingredients`, `utensils`, `actions`, `stages`), frame summaries, signed thumbnails, verification status, and speech ASR status. |
| `POST` | `/media/:mediaId/recipe-draft` | Bearer (Owner) | Deterministically assemble an editable, evidence-backed recipe draft strictly from user-confirmed and corrected AI video observations (excludes rejected & unverified; never invents exact quantities). |
| `PATCH` | `/media/:mediaId/observations/:observationId` | Bearer (Owner) | Human-in-the-loop verification (`confirmed`, `corrected` + `correctedLabel`, `rejected`, or `unverified`) persisted to the observation evidence record. |
| `GET` | `/ai-jobs` | Bearer | List user's AI vision analysis job history (`mediaId`, `status`, `limit`, `offset`). |
| `GET` | `/ai-jobs/:jobId` | Bearer (Owner) | Get live AI job progress (`framesAnalyzed / totalFramesToAnalyze`), latency, errors, and linked analysis results. |

---

## 7. Dadi Dictionary (`/dadi-dictionary`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/dadi-dictionary` | Optional | List curated + community/private terms (`q`, `category`, `region`, `limit`, `offset`). |
| `GET` | `/dadi-dictionary/lookup?q=...` | Optional | Ranked lookup by term, Hindi script, Hinglish alias, or sensory cue. |
| `GET` | `/dadi-dictionary/:termId` | Optional | Get single glossary entry. |
| `POST` | `/dadi-dictionary` | Bearer | Contribute custom family/community term. |
| `DELETE` | `/dadi-dictionary/:termId` | Bearer (Owner) | Delete custom term (`403` for curated built-ins). |

---

## 8. Gesture-to-Quantity & Stage Recognition Intelligence (`/intelligence`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/intelligence/gestures` | Public | List 12 supported gestures, 9 utensil specs, fill-level multipliers, hand-size multipliers, and 27+ ingredient density profiles. |
| `POST` | `/intelligence/gesture-to-quantity` | Optional | Convert `{ gesture, ingredient, count, handSize?, utensil?, fillLevel?, referenceMeasurement?, inputSource?, evidenceQuality?, landmarkSpanRatio? }` into `{ estimatedQuantity, unit, uncertaintyRange, confidence, confidenceBand, visuallyDetected, provenance, explanation[], estimate }` (`visionInferenceOnServer: false`). Never claims `visuallyDetected: true` for manual entries. |
| `GET` | `/intelligence/stage-models` | Public | List the 7 canonical cooking stages (`preparation`, `heating`, `tempering`, `mixing`, `simmering`, `roasting`, `finishing`), active recognizers (`stage_rules_v1`), and future local model slots. |
| `POST` | `/intelligence/recognize-stage` | Public | Classify current cooking stage from `{ transcript?, stageName?, instruction?, visualCues[]?, heatLevel?, utensil?, previousStage?, elapsedSec?, evidenceQuality? }` with conflict detection, confidence bands, and explanations (`usesNeuralModel: false`). |

---

## 9. Cooking DNA (`/cooking-dna`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/cooking-dna` | Bearer | User's persistent Cooking DNA (`archetype`, `flavorProfile`, `tendencies`, `stats`, `gestureCalibrations`). |
| `PATCH` | `/cooking-dna` | Bearer | Update manual flavor preferences (0–100) and recompute. |
| `POST` | `/cooking-dna/recompute` | Bearer | Force full recomputation from session & rescue history. |
| `POST` | `/cooking-dna/calibration` | Bearer | Calibrate personal gesture multiplier via `multiplier` OR `measuredGrams` + `expectedGrams`. |

---

## 10. Personal Cooking Twin (`/cooking-twin`)

All twin endpoints use deterministic, explainable algorithms (`aiModelUsed: false`).

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/cooking-twin/summary` | Bearer | Twin readiness (`learning` vs `calibrated`), archetype, published reference patterns count, flavor profile, tendencies. |
| `POST` | `/cooking-twin/adapt` | Bearer | Adapt `{ recipeId, servings? }` ingredient quantities, stage durations, and sensory nudges to the cook's Cooking DNA. |
| `POST` | `/cooking-twin/predict` | Bearer | Predict `{ recipeId }` success probability, estimated cook duration, and explainable risk flags. |
| `POST` | `/cooking-twin/reference-patterns` | Bearer | Freeze a completed cooking session (`sessionId`, `cookLabel?`, `title?`, `visibility`: `public`/`private`, `notes?`) into a shareable **Reference Pattern** capturing stage durations, heat levels, sensory checkpoints, and Cooking DNA habits. |
| `GET` | `/cooking-twin/reference-patterns` | Bearer | List public + user's private reference patterns (`scope=mine|all`, `recipeId`, `dishType`, `limit`, `offset`). |
| `GET` | `/cooking-twin/reference-patterns/:patternId` | Bearer | Fetch a single reference pattern (`403` if private to another user). |
| `DELETE` | `/cooking-twin/reference-patterns/:patternId` | Bearer (Owner) | Delete owned reference pattern. |
| `POST` | `/cooking-twin/compare` | Bearer | Compare `{ sessionId, referencePatternId }` (another cook's public reference pattern or your own). Returns `overallAlignmentScore` (0–100), `alignmentBand` (`master_match`, `close_track`, `needs_adjustment`, `diverging`), weighted `scoreBreakdown`, `stageComparisons[]` (timing delta, pacing verdict, missing sensory cues, heat match), and actionable `nextGuidance[]`. |

---

## 11. Recipe Rescue (`/rescue`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/rescue/problems` | Public | List 11 supported cooking disaster playbooks. |
| `POST` | `/rescue/diagnose` | Optional | Diagnose `{ problem?, symptoms?, dishType?, pantryItems[]?, sessionId?, stageId? }`. Validates ownership if `sessionId` is supplied. Returns urgency, immediate action, and pantry-ranked dish-appropriate fixes. |
| `GET` | `/rescue/history` | Bearer | List user's past rescue events. |
| `POST` | `/rescue/:rescueId/feedback` | Bearer (Owner) | Record `{ worked: boolean, appliedFixId?, feedbackNotes? }` and recompute Cooking DNA `rescueSuccessRate`. |
