# Andaaz Se — AI Vision Implementation Report

## 1. What Was Implemented

| Capability | Status | Implementation & Module |
|---|---|---|
| **Provider-Independent Vision Registry** | **Implemented & Tested** | [src/ai/visionProviders.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/visionProviders.mjs) — `ollama_vlm` (`qwen3.5:2b` active local) + `nemotron_omni` (OpenAI-compatible vLLM/NIM adapter), GBNF structured JSON schema, confidence clamping, non-utensil hand/finger filter |
| **Ingredient Recognition** | **Implemented & Tested (Real Inference)** | Detects visible ingredients per frame with `visibility: clear | partial | ambiguous`, honest confidence capping (`<= 0.65` for ambiguous, `<= 0.78` for partial), `approxQuantity`, `visualEvidence`, and cross-frame nearby-duplicate skipping (`<= 10s`) |
| **Utensil Recognition** | **Implemented & Tested (Real Inference)** | Detects pans, pots, trays, bowls, plates, spoons, knives, spatulas, lids; explicitly strips human hands/fingers/body parts |
| **Cooking Action Detection** | **Implemented & Tested (2-Frame Temporal Context)** | Passes previous + current frame (`images: [prevB64, currB64]`) into `qwen3.5:2b` to verify real motion/process (`chopping`, `mixing`, `stirring`, `frying`, `boiling`, `grinding`, `pouring`, `kneading`); honesty guard rejects `static_uncertain` or `< 0.55` actions |
| **Cooking-Stage Recognition** | **Implemented & Tested (Model + Separate Deterministic Rule)** | Neural per-frame stage prediction (`preparation`, `ingredient_addition`, `cooking`, `mixing`, `finishing`, `serving`) kept strictly separate from deterministic sequence grouping (`stage_temporal_sequence_v1`) |
| **Speech Understanding (Marathi/Hindi/English)** | **Adapter Ready (CLI Installed, Weights Optional)** | [src/ai/speechProvider.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/speechProvider.mjs) — detects `/opt/homebrew/bin/whisper-cli`, parses timestamps & aligns to extracted frames (`alignTranscriptToFrames`), honestly reports `model_not_downloaded` when GGML weights are absent |
| **Structured Evidence & Human Verification** | **Implemented & Tested** | [src/modules/videoAnalysis.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/videoAnalysis.mjs) — `detectionId`, `videoId`, `frameId`, `temporalContextFrameId`, `timestampSec/Ms/Formatted`, `prediction`, `confidence`, `modelId`, `modelVersion`, `evidenceReference`, `verificationStatus` (`confirm` / `correct` / `reject`), plus Cooking Session Evidence Timeline linkage |
| **API Routes (78 Total, 100% Doc Parity)** | **Implemented & Tested** | [src/app.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/app.mjs) + [API_DOCUMENTATION.md](file:///Users/sneha/Desktop/andaaz-se-api/API_DOCUMENTATION.md): `GET /ai/providers`, `POST /media/:mediaId/analyze`, `GET /media/:mediaId/analysis`, `PATCH /media/:mediaId/observations/:observationId`, `GET /ai-jobs`, `GET /ai-jobs/:jobId` |
| **Out-of-Band Worker** | **Implemented & Tested** | [scripts/video-worker.mjs](file:///Users/sneha/Desktop/andaaz-se-api/scripts/video-worker.mjs) drains both `VIDEO_QUEUE` and `AI_ANALYSIS_QUEUE` outside Lambda |
| **Cook Now Frontend UI** | **Implemented & Visually Verified** | [frontend/src/views/media.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/views/media.mjs) — `Analyse Video` button, frame-count selector, live progress bar, 4 capability cards (Ingredients, Utensils, Actions, Stages + Deterministic Timeline), clickable frame thumbnails, `Confirm / Correct / Reject` controls with inline editor |

---

## 2. Exact Commands to Run Locally

```bash
# Ensure Ollama is running locally with qwen3.5:2b (already installed on this Mac)
ollama list

# Start Local Backend (:3000) + Frontend (:5173)
npm run dev:all

# Open http://127.0.0.1:5173
# 1. Profile Menu -> Profile & Settings -> select Local Backend (http://127.0.0.1:3000)
# 2. Sign in or register
# 3. Cook Now -> Upload Cooking Video -> upload MP4/MOV -> frames extract automatically -> click "Analyse Video"
# 4. Inspect detected ingredients, utensils, actions, stages & click Confirm / Correct / Reject

# Optional standalone worker (processes queued frame extraction + AI analysis jobs):
npm run worker:video -- --once

# Run full automated regression suite (52 tests):
npm test
```
