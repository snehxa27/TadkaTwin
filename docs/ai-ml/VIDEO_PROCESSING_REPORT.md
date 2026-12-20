# Andaaz Se — Video Processing Engine Report (Mission 14)

**Scope:** Real video frame extraction, thumbnail generation, perceptual duplicate filtering, structured evidence storage, Cooking Session Evidence Timeline linkage, out-of-band worker architecture, and frontend frame gallery + inspector.  
**Honest AI Boundary:** This engine performs **real frame extraction only** (`aiVisionApplied: false`). It does **not** perform ingredient recognition, gesture recognition, or visual cooking-stage classification yet; the `runVisualAnalyzers()` plugin hook is ready for Mission 15.

---

## 1. Architecture

Video decoding is **decoupled from the API / Lambda request path** so Lambda's `15s` timeout and `256 MB` memory are never overloaded by heavy video decoding:

```mermaid
flowchart LR
    UI["Cook Now -> Upload Cooking Video\n(frontend/src/views/media.mjs)"]
    API["Andaaz Se API\n(Lambda or Local Server)"]
    Store[("DynamoDB AndaazSeData\nor Local JSON Store")]
    Storage[("S3 andaazse7319\nor .local-storage/")]
    Worker["Out-of-Band Video Worker\n(scripts/video-worker.mjs)\nFFmpeg primary / macOS AVFoundation fallback"]

    UI -- "1. Upload & confirm video" --> API
    API -- "2. POST /media/:id/process\nWrites VIDEO_JOB + VIDEO_QUEUE" --> Store
    Worker -- "3. Reads queued VIDEO_QUEUE item" --> Store
    Worker -- "4. Downloads original video\n(preserved untouched)" --> Storage
    Worker -- "5. Extracts frames + thumbnails\n+ 64-bit aHash deduplication" --> Storage
    Worker -- "6. Writes EXTRACTED_FRAME +\nSESSION#... FRAME# timeline links" --> Store
    UI -- "7. Polls GET /video-jobs/:id\nDisplays signed previews & modal" --> API
```

### Dual Video Decoder Design (Zero External npm Packages, Zero Paid APIs)
1. **Primary Engine — FFmpeg (`ffmpeg` + `ffprobe`):** Auto-detected first (`detectVideoEngine()`). Supports **MP4, MOV, and WebM** across Linux, macOS, Windows, and containers.
   - *Local machine finding:* `/opt/homebrew/bin/ffmpeg` (`8.0.1_1`) is installed on this Mac, but currently fails to launch due to a Homebrew dynamic library mismatch (`Library not loaded: /opt/homebrew/opt/svt-av1/lib/libSvtAv1Enc.3.dylib`, because `svt-av1` was upgraded to `4.3.0`). Run `brew upgrade ffmpeg` anytime to repair FFmpeg and enable WebM decoding too.
2. **Built-in macOS Fallback — Native `AVFoundation` ([scripts/avfoundation-extractor.m](file:///Users/sneha/Desktop/andaaz-se-api/scripts/avfoundation-extractor.m)):** When `ffmpeg` is missing or broken on macOS, the engine automatically compiles and uses Apple's native hardware-accelerated `AVAssetImageGenerator` + `CoreGraphics` + `ImageIO` (zero npm packages, zero Homebrew). Supports **MP4 and MOV** cleanly and returns a clear `UNSUPPORTED_FORMAT` hint for WebM until FFmpeg is repaired.

---

## 2. Processing Workflow

1. **Upload & Confirm:** User uploads a video (MP4/MOV/WebM, up to 25 MB) via `POST /media/prepare-video` → signed `PUT` → `POST /media/:mediaId/confirm`.
2. **Queue Job (`POST /media/:mediaId/process`):**
   - Verifies ownership, `kind === "video"`, and `status === "uploaded"` (`409` if unconfirmed).
   - **Idempotency / Repeat Protection:** If a completed job already exists for the same `mediaId`, `intervalSec`, `maxFrames`, and `dedupeThreshold` (and `force !== true`), it immediately returns the existing job (`reusedExisting: true`) with zero duplicate frames. If a job is already `queued` or `processing`, it returns `alreadyInProgress: true`.
   - Creates `VIDEO_JOB#<jobId>` + a zero-Scan `VIDEO_QUEUE` entry. On Lambda (or when no local decoder exists), the job stays `queued` for `npm run worker:video`; in local dev (`src/server.mjs`), the job runs asynchronously off the request path.
3. **Extract & Deduplicate (`src/processing/videoProcessor.mjs`):**
   - Samples frames at configurable `intervalSec` (`0.5–60s`, default `5s`), capped by `maxFrames` (`1–60`, default `24`).
   - Preserves exact decoded video timestamps (`timestampSec`, `timestampMs`, `timestampFormatted`).
   - Computes a **64-bit average perceptual hash (`aHash`)** per sampled frame and skips consecutive near-identical frames whose Hamming distance `<= dedupeThreshold` (default `4` bits).
   - Writes both a full JPEG frame (`maxWidth: 960px`) and a thumbnail JPEG (`maxWidth: 320px`).
4. **Persist Evidence & Link Timeline:**
   - Original video remains **untouched** at `users/<userId>/videos/<mediaId>.<ext>`.
   - Extracted JPEGs are stored under `users/<userId>/frames/<mediaId>/frame_<idx>_<tsMs>.jpg` and `thumb_<idx>_<tsMs>.jpg`.
   - When the video is attached to a `sessionId`, extracted frames are automatically written as `EVIDENCE_FRAME` records (`captureSource: "video_keyframe"`, `evidenceSource: "video_frame_extractor"`) so they appear on the Cooking Session's **Evidence Timeline**.

---

## 3. Files Changed / Added

| File | Purpose |
|---|---|
| [scripts/avfoundation-extractor.m](file:///Users/sneha/Desktop/andaaz-se-api/scripts/avfoundation-extractor.m) | Native macOS `AVFoundation` frame + thumbnail extractor with 64-bit aHash deduplication and precise `kCMTimeZero` seeking |
| [src/processing/videoProcessor.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/processing/videoProcessor.mjs) | Engine detection (FFmpeg primary + macOS AVFoundation fallback), validation, extraction, perceptual hashing, and Mission 15 `runVisualAnalyzers()` plugin hook |
| [src/modules/videoProcessing.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/videoProcessing.mjs) | Job queue (`VIDEO_QUEUE`), S3/local video retrieval & frame persistence, structured `EXTRACTED_FRAME` & `EVIDENCE_FRAME` writers, idempotency, signed frame URLs |
| [scripts/video-worker.mjs](file:///Users/sneha/Desktop/andaaz-se-api/scripts/video-worker.mjs) | Standalone out-of-band worker (`npm run worker:video`) supporting Local Store AND Live AWS DynamoDB + S3 |
| [src/app.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/app.mjs) | Wired 5 routes: `POST /media/:mediaId/process`, `GET /media/:mediaId/frames`, `GET /video-jobs`, `GET /video-jobs/:jobId`, `GET /media/local-asset` (72 total routes) |
| [frontend/src/api/client.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/api/client.mjs) | Added `processVideo`, `listVideoFrames`, `listVideoJobs`, `getVideoJob` |
| [frontend/src/views/media.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/views/media.mjs) | Added interval selector, live processing status polling, extracted frame count, timestamped thumbnail grid, full-res Frame Inspector modal, error display, and Processing History table |
| [frontend/styles.css](file:///Users/sneha/Desktop/andaaz-se-api/frontend/styles.css) | Added `.frame-grid`, `.frame-card`, `.frame-thumb`, and `.frame-modal-img` |
| [package.json](file:///Users/sneha/Desktop/andaaz-se-api/package.json), [API_DOCUMENTATION.md](file:///Users/sneha/Desktop/andaaz-se-api/API_DOCUMENTATION.md) | Added `worker:video` script and documented all 5 new routes (72/72 parity verified) |
| [test/videoProcessing.test.mjs](file:///Users/sneha/Desktop/andaaz-se-api/test/videoProcessing.test.mjs), [test/e2e.test.mjs](file:///Users/sneha/Desktop/andaaz-se-api/test/e2e.test.mjs) | Added 3 comprehensive automated test suites + updated 72-route doc parity assertion |

---

## 4. Actual Frame Extraction Results (Real 7.95 MB Momo Cooking Video)

Tested end-to-end in real headless Chrome + live local server using the actual `7.95 MB` (`8,336,205` bytes) momo chutney cooking video (`media_1797681757204_0cbf1606.mp4`):

- **Video Properties:** `53.767s` duration · `480 × 854` vertical portrait · `30.00 fps` · MP4 (H.264)
- **Active Engine:** `macos_avfoundation` (FFmpeg auto-skipped due to local Homebrew `libSvtAv1Enc.3.dylib` error)
- **Extraction Time:** `718 ms` (for 11 full-res JPEGs + 11 thumbnails + 64-bit aHash dedupe)
- **Frames Extracted:** **`11` frames** (`5s` interval, `0` duplicates skipped because this fast-cut cooking reel changes scenes every few seconds)
- **Thumbnail Resolution:** `320 × 569` (~53–86 KB each) · **Full-Res Frame Resolution:** `480 × 854` (~118–206 KB each)
- **Chrome Visual Verification:**
  - All `11 / 11` thumbnail `<img>` previews loaded cleanly (`naturalWidth: 320, naturalHeight: 569`, `0` console errors, `0` HTTP errors): [10-video-frames-extracted.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/10-video-frames-extracted.png)
  - Clicking frame `#3` (`00:10.0`) opened the Frame Inspector dialog with full-res `480 × 854` preview and honest `AI Vision: Unavailable (Extraction Only)` label: [11-video-frame-inspector.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/11-video-frame-inspector.png)
- **Evidence Timeline Linkage:** All `11` keyframes appeared automatically in `GET /sessions/:sessionId/timeline`.
- **Repeat Processing Idempotency:** Calling `POST /media/:mediaId/process` again returned `reusedExisting: true` with `11` frames (zero duplicate extraction or orphan files).
- **Corrupted Video Test:** Uploading invalid bytes (`NOT_A_VALID_MP4_VIDEO_STREAM_XYZ`) transitioned the job cleanly to `status: "failed"`, `errorCode: "CORRUPTED_VIDEO"`.

---

## 5. Timestamp Accuracy

- In `macos_avfoundation`, `AVAssetImageGenerator` is configured with `requestedTimeToleranceBefore = kCMTimeZero`, `requestedTimeToleranceAfter = kCMTimeZero`, and `AVURLAssetPreferPreciseDurationAndTimingKey = YES`, recording the **actual decoded `CMTime`** returned by CoreMedia (`timestampSec` + `timestampMs`).
- Observed timestamps on the `53.767s` momo video at `intervalSec = 5`:  
  `00:00.0`, `00:05.0`, `00:10.0`, `00:15.0`, `00:20.0`, `00:25.0`, `00:30.0`, `00:35.0`, `00:40.0`, `00:45.0`, `00:50.0` (exact 5.0-second intervals with zero drift).
- In `ffmpeg`, input-level accurate seek (`-ss <sec> -i <file> -frames:v 1`) preserves exact requested frame timestamps.

---

## 6. Storage Design (Zero New Tables, Zero New Buckets)

Reuses existing DynamoDB table `AndaazSeData` (`pk`/`sk`) and existing S3 bucket `andaazse7319` (or `.local-data/` + `.local-storage/` locally):

| Entity | `pk` | `sk` | Purpose |
|---|---|---|---|
| Processing Job | `VIDEO_JOB#<jobId>` | `META` | Full job state, config, engine, stats, errors |
| User Job History | `USER#<userId>` | `VIDEO_JOB#<createdAt>#<jobId>` | `GET /video-jobs` history list |
| Video Job History | `MEDIA#<mediaId>` | `VIDEO_JOB#<createdAt>#<jobId>` | Idempotency & repeat-run checks |
| Worker Queue | `VIDEO_QUEUE` | `JOB#<createdAt>#<jobId>` | Zero-Scan O(k) worker queue (deleted once claimed/finished) |
| Extracted Frame Evidence | `MEDIA#<mediaId>` | `EXTRACTED_FRAME#<tsPadded>#<frameId>` | Frame ID, video ID, timestamp, image/thumb keys, hash, status, `evidenceSource`, `aiAnalysis` |
| Session Timeline Frame | `SESSION#<sessionId>` | `FRAME#<tsPadded>#<frameId>` | Links extracted keyframes into existing Evidence Timeline |

**S3 / Local Object Layout:**
- Original video (preserved untouched): `users/<userId>/videos/<mediaId>.<ext>`
- Extracted frames & thumbnails: `users/<userId>/frames/<mediaId>/frame_001_0.jpg` & `thumb_001_0.jpg`
- **Access Control:** Every frame/thumbnail URL is either a short-lived S3 SigV4 presigned `GET` URL (AWS mode) or a short-lived HMAC-signed `/media/local-asset?token=...` scoped strictly to `users/<userId>/frames/` (local mode).

---

## 7. Automated Test Results

- `npm test`: **49 / 49 PASSED (0 failed)** — including 3 new `test/videoProcessing.test.mjs` suites and 72/72 `API_DOCUMENTATION.md` route parity.
- `npm run package:lambda`: **PASSED** — rebuilt `dist/andaaz-se-api.zip` (`85.31 KB`, 31 files, cold-start verified cleanly; NOT deployed to live AWS pending your approval).
- Real 7.95 MB momo video Chrome E2E verification: **PASSED** (`11/11` real thumbnails loaded, Frame Inspector verified, `11/11` Evidence Timeline links, idempotent repeat `reusedExisting: true`, corrupted video `CORRUPTED_VIDEO`, `0` console/HTTP errors).

---

## 8. Limitations & Next-Mission Readiness

1. **Frame extraction only (`aiVisionApplied: false`):** No ingredient recognition, gesture vision, or visual stage classifier is active yet. Mission 15 can register local ONNX/CLIP/MediaPipe analyzers via `runVisualAnalyzers(frameRecord, analyzers)` without changing storage or API shapes.
2. **Homebrew FFmpeg repair needed for WebM on this Mac:** Because `/opt/homebrew/bin/ffmpeg` currently fails on `libSvtAv1Enc.3.dylib`, MP4 and MOV work immediately via `macos_avfoundation`, while WebM requires running `brew upgrade ffmpeg`.
3. **Live AWS Lambda not updated yet:** Per mission boundaries, the newly packaged `dist/andaaz-se-api.zip` (85.31 KB) was NOT deployed to live AWS `andaaz-se-api`. Once you approve deploying it (plus adding `s3:PutObject/GetObject` for `andaazse7319/users/*`, which is already covered by `AndaazSeAppAccess`!), live AWS uploads will queue jobs in DynamoDB and `STORAGE_BACKEND=dynamodb npm run worker:video` will extract frames directly from S3 `andaazse7319`!

---

## 9. How to Run Locally

```bash
# 1. Start local backend (:3000) + frontend (:5173)
npm run dev:all
# Open http://127.0.0.1:5173 -> Profile & Settings -> choose Local Backend (http://127.0.0.1:3000)
# Sign in -> Cook Now -> Upload Cooking Video -> select an MP4/MOV clip -> Upload Cooking Video

# 2. Optional: run standalone worker directly against queued local jobs
npm run worker:video -- --once

# 3. Optional (once Lambda is updated): run standalone local worker against live AWS DynamoDB + S3
STORAGE_BACKEND=dynamodb AWS_PROFILE=andaaz-se-api npm run worker:video

# 4. Optional (to enable WebM decoding alongside MP4/MOV on macOS):
brew upgrade ffmpeg
```
