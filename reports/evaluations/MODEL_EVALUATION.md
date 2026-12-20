# Andaaz Se — Local AI & Model Evaluation Report

## 1. Host Hardware Benchmark (Measured)

Measured directly on the development machine before selecting any local AI tooling:

| Metric | Measured Value | Engineering Implication |
|---|---|---|
| **CPU / Arch** | Apple M1 (8 cores, `arm64`) | Fast NEON/CoreML inference for small quantized models |
| **Total Unified RAM** | **8.00 GB** | Strict memory budget; large 7B+ LLMs or VLMs (4–8 GB) cause swap thrashing |
| **Free RAM at Measurement** | **0.13 GB** | Running background Ollama 7B+ models is NOT safe alongside IDE + browser |
| **Preinstalled Free Tools** | `node v26.4.0`, `python3`, `ffmpeg`, `ollama` | `ffmpeg` is available for local keyframe extraction; no heavy model downloads performed |

---

## 2. Implemented Engine Benchmarks (Measured — 1,000 Iterations Each)

Measured via `node` `performance.now()` and `process.memoryUsage()` on the exact production modules:

| Engine | Module | 1,000 Calls Total | Avg Latency / Call | Node Process RSS | External Deps |
|---|---|---|---|---|---|
| `gesture_physics_density_v2` | `src/modules/gestureIntelligence.mjs` | `9.47 ms` | **`9.5 µs`** | `50.73 MB` | `0` |
| `stage_rules_v1` | `src/intelligence/stageRecognition.mjs` | `5.56 ms` | **`5.6 µs`** | `50.73 MB` | `0` |
| `personal_cooking_twin_compare_v2` | `src/modules/cookingTwin.mjs` | `5.84 ms` | **`5.8 µs`** | `50.73 MB` | `0` |
| `recipe_rescue_playbook_v2` | `src/modules/recipeRescue.mjs` | `2.18 ms` | **`2.2 µs`** | `50.73 MB` | `0` |

**Takeaway:** All 4 active intelligence engines run in **< 10 microseconds per call** inside **~51 MB RSS**, fitting comfortably in both an 8 GB local Mac and a 128–256 MB AWS Lambda Free Plan function.

---

## 3. Evaluation of Free & Open-Source Local Models (For Future Multimodal Upgrades)

Evaluated strictly for **8 GB RAM compatibility**, **Apache/MIT open-source licensing**, **$0 API cost**, and **zero AWS GPU cost**:

| Modality | Candidate Open-Source Model | Disk / RAM Footprint | Where It Should Run | Verdict for Andaaz Se |
|---|---|---|---|---|
| **Hand Gesture Landmarks** | **MediaPipe Hands** (`@mediapipe/tasks-vision`, Apache 2.0) | ~10 MB / ~60 MB RAM | **Client browser / mobile** | **Recommended (Phase 2):** Runs free on the user's device, computes `landmarkSpanRatio` and gesture class, sends lightweight JSON to `/intelligence/gesture-to-quantity`. Zero server RAM/cost. |
| **Cooking Frame Visual Cues** | **MobileNetV3-Small** or **OpenCLIP ViT-B-32 (ONNX INT8)** | 10–150 MB / 120–350 MB RAM | **Client ONNX Runtime Web** or local optional Python worker | **Recommended (Phase 2):** Lightweight enough for 8 GB Mac and browser WebGPU/WASM; emits `visualCues[]` into `/sessions/:id/observations` (`provenanceClass: "model_prediction"`). |
| **Speech Transcripts (Hindi / Marathi / Hinglish)** | **whisper.cpp `tiny` / `base`** (MIT, quantized `q5_1`) | 31–60 MB / 150–300 MB RAM | **Local dev CLI / mobile on-device** | **Recommended (Phase 2):** Handles Hinglish/Marathi speech offline within 300 MB RAM; posts text to `POST /sessions/:id/observations` (`modality: "speech_transcript"`). |
| **Video Keyframe Extraction** | **FFmpeg** (already installed locally at `/opt/homebrew/bin/ffmpeg`) | 0 MB download / ~40 MB RAM | **Local dev / client** | **Ready locally:** Extract 1 frame every 5s from cooking videos without paid cloud transcoding. |
| **Local 7B–8B Multimodal LLMs (e.g., LLaVA-7B / Qwen2.5-VL-7B via Ollama)** | 4.5–6.5 GB quantized weights | 5–7 GB RAM | Local only | **Rejected for this 8 GB host & Lambda:** Would exhaust the 8 GB unified RAM and cannot run on AWS Lambda Free Plan. |

---

## 4. Architectural Decision

1. **Keep the deterministic intelligence layer as the always-on primary engine & permanent fallback** (`<10 µs`, `51 MB` RSS, 100% explainable, zero hallucination risk).
2. **Do not install heavy ML models on the 8 GB host or Lambda backend.** Run MediaPipe Hands and tiny quantized vision/ASR models on the **client device** (or an optional local companion script) feeding structured observations with explicit `modelId` and `provenanceClass: "model_prediction"` into `POST /sessions/:sessionId/observations`.
3. **Never claim neural inference until a real model adapter is registered and tested with real media inputs.**
