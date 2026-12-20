# Andaaz Se — Known Limitations & Honest Boundaries

**Updated:** 2026-12-20 (`v4.1_grounded` Hackathon Candidate)

This document records every genuine current limitation so judges and reviewers know exactly what runs on AWS, what runs locally, what uses real neural AI, and what uses deterministic rules.

---

## 1. AWS Cloud vs. Local Worker Boundary
- **AI Vision & Frame Extraction run on the local worker (`₹0`), not inside AWS Lambda:** Real neural inference (`qwen3.5:2b` via Ollama, `2.3 GB` on Apple M1 GPU) and video decoding (`AVFoundation`/`FFmpeg`) run out-of-band in `npm run worker:video` connected directly to AWS DynamoDB (`AndaazSeData`) and S3 (`andaazse7319`), keeping Lambda fast within its 15s / 256 MB limits.
- **Lambda ZIP pending approval:** All 79 routes are live on `https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com`. The latest local package (`dist/andaaz-se-api.zip`, `122.75 KB`, cold-start verified) adds server-side stale-job recovery, `?lightweight=1` polling, and `summary.textEvidence` on Lambda — awaiting explicit user approval to deploy. Meanwhile, the frontend (`media.mjs`) already derives `textEvidence` and certainty bands from `observations[]` cleanly against the currently live Lambda.
- **Short-lived `aws login` STS tokens:** When running the local worker against AWS via `aws login`, STS tokens expire every ~15 minutes; `scripts/video-worker.mjs` now auto-refreshes credentials every 11 minutes (and reactively on expiry), provided the underlying `aws login` session remains active.
- **Frontend hosting:** `frontend/` runs locally on `http://127.0.0.1:5173` pointed at live AWS API Gateway; public HTTPS static hosting (S3 + CloudFront) and locking `CORS_ORIGIN` remain post-hackathon steps.

---

## 2. Compact Local VLM (`qwen3.5:2b`) Limitations
- **2B Model Recall & Action Limits:** On an 8 GB Mac M1, `qwen3.5:2b` (`Q8_0`) still misses some subtle cooking cues (e.g., `frying` / `frying oil` on ~half of deep-frying frames, or occasional utensils when multiple tools appear together). On 2-frame temporal pairs with moderate visual change (`dist ∈ [16, 30]`), Qwen 2B can still occasionally bleed a utensil from Frame A into Frame B (measured in our `v4.1` two-stage benchmark: `F1 = 0.572` with 3 temporal pairs vs `0.781` on single-frame milestones).
- **Non-Calibrated Model Confidence:** Small VLM numeric scores are not calibrated probabilities; Andaaz Se caps them into conservative qualitative bands (`Clearly visible (est.) ≤ 0.82`, `Partially visible ≤ 0.58`, `Uncertain — verify ≤ 0.42`, `Text only ≤ 0.48`) and requires human **Confirm / Correct / Reject** before saving into recipes.
- **2D Frames Cannot Measure Exact Quantities or Heat:** Numeric gram/ml quantities and flame/aroma cues are never invented from 2D video frames; generated recipe drafts leave quantities blank (`By taste`) and prompt the cook to enter exact or *andaaz* units.
- **Processing Latency:** Local M1 inference averages `~21–33s/frame` (`~2–3.3 min` for 6 frames), designed for async background processing with live progressive UI updates rather than real-time video streaming.
- **Speech & Larger VLM Adapters Ready but Optional:** `whisper.cpp` (`speechProvider.mjs`) awaits optional ~466 MB `ggml-small.bin` download for Marathi/Hindi/English transcription; `nemotron_omni` (`visionProviders.mjs`) awaits a GPU `NEMOTRON_API_URL` endpoint.
- **Local Homebrew FFmpeg:** Local `ffmpeg` has a broken Homebrew shared library (`libSvtAv1Enc.3.dylib`), so `.mp4` and `.mov` decode via macOS hardware `AVFoundation`; `.webm` requires `brew upgrade ffmpeg`.

---

## 3. Deterministic Engines (Explicitly Not AI)
- **Two-Stage Scene Scanner (`scanVideoTimeline` / `selectSampleFrames`):** Deterministic `aHash64` perceptual hashing (`< 1 ms`).
- **Recipe Draft Assembler (`recipe_draft_assembler_v1`):** Deterministic structuring of user-confirmed observations.
- **Personal Cooking Twin Comparison (`personal_cooking_twin_compare_v2`):** Transparent weighted deterministic rules (`aiModelUsed: false`).
- **Gesture-to-Quantity (`gesture_physics_density_v2`) & Recipe Rescue (`recipe_rescue_playbook_v2`):** Deterministic culinary physics and rescue playbooks.
