# Andaaz Se — Real AI Inference Comparison Report (Qwen Output Truncation Fix)

**Date:** 2026-12-19  
**Model:** Local Ollama `qwen3.5:2b` (`Q8_0`, 1.9B LLM + 331M CLIP vision, Apache 2.0, ₹0)  
**Hardware:** Apple Mac M1, 8 GB RAM  
**Test Asset:** Actual 7.95 MB (`8,336,205` bytes) momo chutney cooking video (`11` frames extracted at 5s interval via `macos_avfoundation`, `6` key frames sampled with 2-frame temporal context)

---

## 1. Root Cause & Changes Made ([visionProviders.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/visionProviders.mjs))

- **Previous Failure:** `num_predict: 320` and `num_ctx: 1536` caused `qwen3.5:2b` to hit the output token ceiling mid-JSON on busy 2-frame cooking scenes, silently truncating **3 of 6 frames** (50% completion).
- **Fix Applied:**
  1. Raised Ollama `num_predict` from `320` → **`640`** (`DEFAULT_OLLAMA_NUM_PREDICT`, env-overridable via `OLLAMA_NUM_PREDICT`) and `num_ctx` from `1536` → **`2048`**.
  2. Tightened `buildCookingFramePrompt()` so every `visualEvidence` is kept to 2–5 words, `stage.reason` <= 6 words, and `sceneSummary` <= 12 words.
  3. Preserved strict JSON schema (`format: VISION_JSON_SCHEMA`) and hardened `normalizeVisionOutput()` to reject truncated output (`done_reason === "length"` → `AI_OUTPUT_TRUNCATED`) and schema-incomplete objects (`AI_INCOMPLETE_OUTPUT`) instead of ever fabricating detections.
  4. Persisted `evalCount` and `finishReason` on `AI_FRAME_ANALYSIS` records in [videoAnalysis.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/videoAnalysis.mjs#L438-L443).

---

## 2. Before vs. After Real Inference Results (Same 7.95 MB Momo Video)

| Metric | Before (`num_predict=320`, `num_ctx=1536`) | After (`num_predict=640`, `num_ctx=2048`) | Delta |
|---|---:|---:|---|
| **Frames Completed** | **3 / 6 (50%)** | **6 / 6 (100%)** | **+3 frames (+100%)** |
| **Truncated / Skipped Frames (`frameWarnings`)** | **3** | **0** | **−3 (eliminated)** |
| **Total Structured Observations** | 17 | **36** | +19 (+112%) |
| **2-Frame Temporal Context Frames** | 2 | **5 / 5 paired frames** | Full coverage |
| **Nearby Duplicate Ingredients Skipped** | — | **1** | Active dedupe |
| **Avg Latency per Frame** | `24s–58s` | **`41.2s`** (`247.4s` total model time) | Stable & predictable |
| **GPU VRAM (`ollama ps`)** | `2.3 GB` (`100% GPU`) | **`2.3 GB` (`100% GPU`)** | **0 MB extra VRAM** |
| **Node.js Process RSS** | `16.0 MB` | **`16.9 MB`** | Flat |
| **Fabricated Detections** | `0` | **`0`** | Strict honesty kept |

---

## 3. Actual Real Detections from the 6 / 6 Run

- **Ingredients (11 unique across 6 frames):** `tomatoes (98%)`, `tomato sauce (98%)`, `herbs (98%)`, `chili sauce (75%, partial)`, `onions (75%, partial)`, `liquid (75%, partial)`, `oil or liquid (75%, partial)`, `sauce (75%, partial)`, plus honest 2B visual confusions (`potato` / `shrimp` on pleated momos, and `pot` once placed in ingredients).
- **Utensils (9 unique, 0 human hands):** `spoon (99%, 2 frames)`, `tray (99%)`, `pan (99%)`, `metal bowl (99%)`, `small glass bowl (99%)`, `pan or skillet (99%)`, `chopsticks (99%)`, `plate (95%)`, `glass container (95%)`.
- **Cooking Actions (2-frame temporal context verified):**
  - `stirring (99%, temporal=true)` across 5 frames (`00:00.0`–`00:50.0`)
  - `pouring (99%, temporal=true)` across 3 frames (`00:10.0`, `00:20.0`, `00:40.0` — e.g., `"herbs being poured from bowl into pan"`)
- **Cooking Stages (Neural vs. Deterministic Separated):**
  - **Model predictions (`provenanceClass: "model_prediction"`):** `preparation (95%)` at `00:00.0`, `cooking (99%)` across `00:10.0`–`00:50.0`.
  - **Deterministic sequence (`provenanceClass: "deterministic_rule"`, `stage_temporal_sequence_v1`):** `00:00.0 preparation` → `00:10.0–00:50.0 cooking`.

---

## 4. Honest Limitations Remaining

1. **Small 1.9B Vision Accuracy:** `qwen3.5:2b` still occasionally mistakes pleated momos for `"potato"` or `"shrimp"`, and once emitted `"pot"` inside `ingredients`. Because all detections default to `verificationStatus: "unverified"`, users can confirm, correct, or reject them in one click.
2. **Latency on 8 GB M1:** `~41s/frame` (~4.2 min for 6 frames) is fine for background worker processing (`npm run worker:video`), not real-time streaming.
3. **No Fabrication Guarantee:** If any frame still exceeds `640` tokens or returns malformed JSON, `visionProviders.mjs` throws `AI_OUTPUT_TRUNCATED` or `AI_INCOMPLETE_OUTPUT` and records a clear warning rather than inventing detections.
