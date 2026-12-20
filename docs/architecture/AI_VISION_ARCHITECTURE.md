# Andaaz Se — AI Vision & Multimodal Architecture

## 1. End-to-End Pipeline

```mermaid
flowchart LR
    UI["Cook Now -> Upload Cooking Video\n(frontend/src/views/media.mjs)"]
    API["Andaaz Se API (Lambda / Local)\nFast metadata + queue endpoints"]
    Store[("DynamoDB AndaazSeData\nor Local JSON Store")]
    Storage[("Amazon S3 andaazse7319\nor .local-storage/")]
    Worker["Out-of-Band Worker\n(scripts/video-worker.mjs)"]
    Extract["Frame Extractor\n(FFmpeg / macOS AVFoundation)"]
    Registry["Vision Provider Registry\n(src/ai/visionProviders.mjs)"]
    Ollama["Local Ollama VLM\nqwen3.5:2b (2.3 GB GPU)"]
    Nemotron["NVIDIA Nemotron 3 Nano Omni\n(Optional via NEMOTRON_API_URL)"]
    Speech["Local Speech Adapter\nwhisper.cpp (mr / hi / en)"]

    UI -- "1. Upload & confirm video" --> API
    API -- "2. Enqueue VIDEO_QUEUE / AI_ANALYSIS_QUEUE" --> Store
    Worker -- "3. Drain queues outside Lambda" --> Store
    Worker -- "4. Extract timestamped frames" --> Extract
    Extract -- "5. Save JPEGs (preserve original video)" --> Storage
    Worker -- "6. Analyze consecutive frame pairs" --> Registry
    Registry --> Ollama
    Registry -. "If NEMOTRON_API_URL set" .-> Nemotron
    Worker -. "If GGML weights present" .-> Speech
    Worker -- "7. Persist AI_OBS# + AI_FRAME# + SESSION OBS#" --> Store
    UI -- "8. Display detections + Confirm/Correct/Reject" --> API
```

---

## 2. Core Architectural Guarantees

1. **Provider Independence ([src/ai/visionProviders.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/visionProviders.mjs)):**
   - Every vision provider implements `checkAvailability()` and `analyzeFrame({ imageBuffer, prevImageBuffer, timestampFormatted, prevTimestampFormatted })`.
   - Swapping `qwen3.5:2b` for NVIDIA Nemotron 3 Nano Omni, Qwen2.5-VL-7B, or a future ONNX model requires **zero changes** to `videoAnalysis.mjs`, routes, DynamoDB keys, or frontend UI.
2. **Lambda Isolation:**
   - Heavy video decoding and neural inference NEVER execute inside AWS Lambda's `15s / 256 MB` request path. Lambda queues jobs into zero-Scan `VIDEO_QUEUE` and `AI_ANALYSIS_QUEUE` partitions; `scripts/video-worker.mjs` drains them out-of-band.
3. **Strict Provenance Separation:**
   - **Neural Model Predictions:** Stored with `provenanceClass: "model_prediction"`, `modelId`, `modelVersion`, `provider`, `confidence`, `visibility`, and `evidenceReference`.
   - **Deterministic Supporting Logic:** Stage progression smoothing (`stage_temporal_sequence_v1`) is computed separately with `provenanceClass: "deterministic_rule"` and never mixed into raw neural outputs.
   - **User-Confirmed / Corrected / Rejected Evidence:** Stored explicitly on each observation (`verificationStatus`, `correctedLabel`, `correctionNote`, `verifiedAt`, `verifiedBy`).
4. **Zero-Table-Expansion Storage (`AndaazSeData`, `pk` / `sk`):**
   - `VIDEO_JOB#<jobId>` / `META` and `AI_JOB#<jobId>` / `META`
   - `VIDEO_QUEUE` / `JOB#<ts>#<id>` and `AI_ANALYSIS_QUEUE` / `JOB#<ts>#<id>` (deleted on claim/finish)
   - `MEDIA#<mediaId>` / `EXTRACTED_FRAME#<tsPadded>#<frameId>`
   - `MEDIA#<mediaId>` / `AI_FRAME#<tsPadded>#<frameId>`
   - `MEDIA#<mediaId>` / `AI_OBS#<tsPadded>#<detectionId>`
   - `SESSION#<sessionId>` / `OBS#<tsPadded>#<obsId>` (links `model_prediction` summaries into the Evidence Timeline)
