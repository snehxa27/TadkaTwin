# Andaaz Se — Phase 2: Visual AI Intelligence Final Report (Mission 16)

**Date:** 2026-12-19  
**Budget Spent:** **₹0**  
**AWS Status:** Live AWS deployment untouched and preserved; local `dist/andaaz-se-api.zip` rebuilt and cold-start verified (`98.66 KB`, 34 files, awaiting your approval before any cloud update).

---

## 1. Executive Summary

Andaaz Se has progressed from **Video Upload → Frame Extraction** to a genuinely working, zero-budget, evidence-backed pipeline:

> **VIDEO UPLOAD → FRAME EXTRACTION → REAL LOCAL AI VISION (`qwen3.5:2b` on M1 GPU) → INGREDIENTS, UTENSILS, TEMPORAL ACTIONS & STAGES → USER VERIFICATION (CONFIRM / CORRECT / REJECT) → EVIDENCE TIMELINE**

All **52 / 52 automated tests** pass, all **78 / 78 API routes** match [API_DOCUMENTATION.md](file:///Users/sneha/Desktop/andaaz-se-api/API_DOCUMENTATION.md) 100%, and real neural inference was executed end-to-end on the actual **7.95 MB momo cooking video** with verified Desktop & Mobile Chrome screenshots.

---

## 2. Models Used & Hardware Fit (Mac M1, 8 GB RAM)

| Role | Model / Tool | Memory & Speed | Provenance / Honesty |
|---|---|---|---|
| **Active Vision AI (Local ₹0)** | **Ollama `qwen3.5:2b`** (`Q8_0`, 1.9B LLM + 331M CLIP vision, Apache 2.0) | **`2.3 GB` `100% GPU`**, Node RSS **`16 MB`**, `24s–58s/frame` | Genuine neural inference (`provenanceClass: "model_prediction"`) |
| **Target Omni Adapter (Ready)** | **NVIDIA Nemotron 3 Nano Omni** (`31.6B MoE`) | Requires 21–62 GB VRAM (too large for 8 GB M1) | Provider adapter wired ([visionProviders.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/visionProviders.mjs)); fails gracefully with `AI_PROVIDER_UNAVAILABLE` until `NEMOTRON_API_URL` is configured |
| **Deterministic Stage Support** | `stage_temporal_sequence_v1` | `< 1 ms` | Explicitly separated with `provenanceClass: "deterministic_rule"` |
| **Speech Recognition (Marathi/Hindi/English)** | `whisper.cpp` (`whisper-cli` installed) | ~466 MB model / ~850 MB RAM when downloaded | Adapter implemented ([speechProvider.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/speechProvider.mjs)); honestly reports `model_not_downloaded` until `ggml-small.bin` is added |

---

## 3. All 4 Phase 2 Capabilities — Real Results on the 7.95 MB Momo Video

1. **Ingredient Recognition:** Detected `tomatoes (78%, partial)`, `onions (78%, partial)`, `chili sauce (65%, ambiguous)`, `garlic cloves (62%, ambiguous)`, `garlic powder (65%, ambiguous)`, plus honest 2B misclassifications (`pancakes`, `shrimp` on pleated momos — visibly tagged `partial` and capped `<= 78%`). Cross-frame nearby-duplicate deduplication (`canonicalEntityKey` + 10s window) prevents repetitive clutter.
2. **Utensil Recognition:** Accurately detected `tray (99%)`, `spoon (99%)`, `glass bowl (99%)`, `plate (98%)`, `knife (92%)` — with **zero** human hands/fingers falsely listed as utensils.
3. **Cooking Action Detection (2-Frame Temporal Context):** Passed consecutive frames (`t_prev` + `t_curr`) into `qwen3.5:2b`; detected `mixing [2-frame] (99%)` at `00:20.0` while honestly refusing to hallucinate actions on static frames (`static_uncertain` / `< 0.55` filtered).
4. **Cooking-Stage Recognition:** Neural model predicted `cooking (99%)` at `00:20.0` and `preparation (91%)` at `00:50.0`; deterministic helper `stage_temporal_sequence_v1` separately summarized progression `00:00.0:preparation -> 00:20.0:cooking -> 00:50.0:preparation`.
5. **Structured Evidence & User Corrections (Verified in Real Chrome):** Every observation carries `detectionId`, `videoId`, `frameId`, `temporalContextFrameId`, `timestampSec/Ms/Formatted`, `prediction`, `confidence`, `modelId`, `modelVersion`, `evidenceReference`, and `verificationStatus`. Verified **Confirm**, **Correct** (`dark condiment` → `kashmiri red chili`), and **Reject** in Chrome + persisted cleanly across full `Page.reload()`.

---

## 4. Honest Accuracy & Hardware Limitations

1. **2B Model Visual Mistakes on Regional Indian Dishes:** At 1.9B parameters, `qwen3.5:2b` occasionally mislabels pleated momos as `"pancakes"` or `"shrimp"` and white salt granules as `"garlic powder"`. Our ambiguity tagging (`partial`/`ambiguous`), confidence capping, and one-click **Confirm / Correct / Reject** workflow mitigate this honestly rather than hiding errors.
2. **Latency & Token Budget on 8 GB M1:** 2-frame GBNF inference takes `~24s–58s/frame` on M1 8 GB. In the 6-frame run, 3 frames exceeded the `320`-token cap and were skipped gracefully via `frameWarnings` while 3 frames produced 17 valid observations (raising `num_predict` to `420` when running standalone worker without Chrome improves completion rate).
3. **Fast Micro-Actions Between 5s Frames:** Actions shorter than the 5-second sampling interval (e.g., quick knife chops or spice pinches) cannot be reliably seen from 5s keyframes; denser sampling (1–2s) or a dedicated optical-flow/video-encoder model on GPU is needed for high-recall action recognition.
4. **Speech Weights Not Downloaded Yet:** `whisper-cli` is installed, but downloading `ggml-small.bin` (~466 MB) is left optional to avoid unnecessary disk consumption on the 31 GB free partition.

---

## 5. Screenshots & Companion Reports

- **Screenshots:**
  - [Desktop AI Vision Results (Ingredients & Utensils)](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/12-ai-vision-results-desktop.png)
  - [Desktop Frame-Linked Evidence & User Verification](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/13-ai-vision-observations-desktop.png)
  - [Mobile AI Vision Layout (390×844, Zero Overflow)](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/14-ai-vision-mobile.png)
- **Companion Mission Reports:**
  - [NEMOTRON_EVALUATION_REPORT.md](file:///Users/sneha/Desktop/andaaz-se-api/NEMOTRON_EVALUATION_REPORT.md)
  - [AI_VISION_ARCHITECTURE.md](file:///Users/sneha/Desktop/andaaz-se-api/AI_VISION_ARCHITECTURE.md)
  - [AI_VISION_IMPLEMENTATION_REPORT.md](file:///Users/sneha/Desktop/andaaz-se-api/AI_VISION_IMPLEMENTATION_REPORT.md)
  - [AI_MODEL_BENCHMARK.md](file:///Users/sneha/Desktop/andaaz-se-api/AI_MODEL_BENCHMARK.md)
  - [AI_VISION_TEST_REPORT.md](file:///Users/sneha/Desktop/andaaz-se-api/AI_VISION_TEST_REPORT.md)

---

## 6. Automated Regression Suite & Remaining Work

- **`npm test`:** **52 / 52 PASSED** (0 failed, 0 skipped, 78/78 API doc parity).
- **`npm run package:lambda`:** **PASSED** (`dist/andaaz-se-api.zip`, `98.66 KB`, 34 files, cold-start verified).
- **Remaining Optional Work (Awaiting Your Approval / Next Phase):**
  1. Deploy updated `dist/andaaz-se-api.zip` to live AWS Lambda `andaaz-se-api` so live AWS also exposes the 11 new video-processing & AI-analysis endpoints (then run `STORAGE_BACKEND=dynamodb npm run worker:video` locally to process S3 videos for ₹0!).
  2. Download `ggml-small.bin` (~466 MB) into `~/.cache/whisper/` to activate live Marathi/Hindi/English speech transcription via `whisper-cli`.
  3. Feed user-confirmed AI ingredient/utensil/stage detections automatically into Personal Cooking Twin comparisons in Phase 3.
