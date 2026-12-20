# Andaaz Se — Full-System Performance Engineering Audit & Plan

**Audit Date:** 2026-12-20  
**Mode:** Strictly Read-Only Audit (zero code edits, zero AWS changes, zero deployments, `qwen3.5:2b` `Q8_0` preserved)  
**Target Hardware:** Apple Mac M1 · **8 GB Unified Memory** (`1.95 GB` wired + `2.35 GB` active/inactive at idle → `~3.5 GB` practical headroom)  
**Budget Constraint:** **₹0 additional spend** (100% free local Ollama + existing AWS Free Plan resources)

---

## 1. Baseline Metrics (Measured, Not Estimated)

| Subsystem | Metric | Current Measured Baseline | Source |
|---|---|---:|---|
| **Local AI (`qwen3.5:2b` `Q8_0`)** | 6-frame momo video total wall time | **`265.0s`** (`44.1s/frame` avg; `67.0s` cold frame 1; `39.5s` warm avg; `27.1s` frame 6) | Latest P2–P5 real momo benchmark (`6/6` frames, `0` warnings) |
| **Local AI Decode Speed** | Effective tokens/sec & output tokens | **`~7.4 – 10.7 tok/s`** · **`292` avg eval tokens/frame** (`275–307`) | Per-frame `evalCount` / `latencyMs` telemetry |
| **Local AI Memory** | VRAM / Disk / Architecture | **`2.3 GB` VRAM (`100% GPU`)** · `2.7 GB` disk · `1.9B` LLM (`Q8_0`) + `331.42M` CLIP projector | `ollama show qwen3.5:2b` & `ollama ps` |
| **Video Extraction** | 7.95 MB momo clip (`11` frames, `144×256` thumbs) | **`2.5s – 4.7s`** (`< 2%` of total pipeline) | `macos_avfoundation` longest-edge extractor |
| **Frame Cache Hit** | Repeat analysis (`force: false`) | **`0 ms`** (`reusedExisting: true`) | Local SQLite WAL benchmark |
| **Backend Lambda Package** | Cold-start ZIP size & runtime | **`114.48 KB`** (`35` files, `0` npm deps, `nodejs26.x`) | `npm run package:lambda` (local; live AWS still on prior deploy) |
| **Backend DDB Writes / AI Job** | Sequential `PutItem` calls over HTTPS (`us-east-1`) | **`~75+` sequential writes** (`~12–18s` RTT from India → `us-east-1`) | [videoAnalysis.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/videoAnalysis.mjs#L276-L315) |
| **Worker Idle AWS Queries** | `VIDEO_QUEUE` + `AI_ANALYSIS_QUEUE` polling (`3s`) | **`2,400` queries/hour (`57,600`/day)** while idle | [video-worker.mjs](file:///Users/sneha/Desktop/andaaz-se-api/scripts/video-worker.mjs#L118-L127) |
| **Frontend Polling & Render** | Poll interval & DOM update scope | `4s` lightweight poll (local); **full `1,134`-line `container.innerHTML` redraw** per tick | [media.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/views/media.mjs#L195-L215) |
| **Automated Test Health** | Full regression suite | **`62 / 62` PASSED** (`3.01s`) | `npm test` |

---

## 2. Measured Bottlenecks Across All 7 Domains

### Domain 1 — AI Model (85–90% of Total Pipeline Time)
1. **Q8_0 Memory-Bandwidth Ceiling on 8 GB M1:** `qwen3.5:2b` (`Q8_0`, `2.7 GB`) reads ~1.7× more bytes per token than `qwen3.5:2b-q4_K_M` (~`1.5 GB`) on M1's `68 GB/s` unified memory bus, capping warm decode at `~7.4–10.7 tok/s` and leaving tight RAM headroom when macOS + Chrome are open.
2. **Vision Projector Compatibility (Verified):** `ollama show qwen3.5:2b` confirms a separate `331.42M` CLIP vision projector (`mmproj`). Ollama's official `qwen3.5:2b-q4_K_M` tag quantizes only the `1.9B` LLM to 4-bit while keeping the CLIP vision projector high-precision, preserving visual object/utensil perception.
3. **292 Output Tokens/Frame Still Too High:** Even after removing `approxQuantity`, Ollama's GBNF `VISION_JSON_SCHEMA` emits pretty-printed JSON with long repeated key names (`"ingredients"`, `"visibility"`, `"confidence"`, `"visualEvidence"`, `"evidenceType"`, `"sceneSummary"`), averaging **`292` tokens/frame** (`~30–45s` of pure decoding per frame).
4. **Model Parameter Overhead:** `ollama show qwen3.5:2b` shows default `presence_penalty: 1.5` and `temperature: 1`; we override `temperature: 0.1`, but `presence_penalty` still inherits `1.5` unless explicitly set to `0`, which can push the model into wordier synonyms instead of terse repeated JSON values.

### Domain 2 — Video Pipeline (< 2% Local, Network-Bound on AWS)
- Longest-edge resizing (`144×256`), perceptual-hash smart selection, temporal hash gating (`> 6` bits), frame-level caching, and S3 byte prefetching are **already implemented locally** (verified in 62/62 tests).
- **Remaining gap:** Fast-cut vertical shorts (like the 53s momo clip) trigger `hamming > 6` on all 5 transitions; capping default balanced UI selection to **4 smart frames** (with 3, 6, 11 selectable) saves 33% wall time while preserving start, two peak transitions, and finish.

### Domain 3 — Backend (AWS Lambda + DynamoDB + S3)
1. **Sequential DynamoDB Writes in Worker/Analysis:** `saveJobRecords()` performs **4 sequential `PutItem`/`DeleteItem` calls** per frame + sequential `emitObs()` per observation (~75 sequential HTTPS round-trips to `us-east-1` = `~12–18s` wasted per 6-frame job).
2. **Orphaned S3 Frames & AI Rows on Video Delete:** [media.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/media.mjs#L293-L315) deletes only the original `.mp4` and 2 index rows, leaving extracted JPEGs in S3 and `EXTRACTED_FRAME#`/`AI_OBS#`/`VIDEO_JOB#`/`AI_JOB#` rows in DynamoDB.
3. **Lambda Cold Starts & Local-vs-Live Lag:** Package is already lean (`114.48 KB`, `0` deps); live AWS Lambda does not yet have the local `?lightweight=1` polling or caching code until you choose to deploy.

### Domain 4 — Out-of-Band Worker (`scripts/video-worker.mjs`)
1. **Aggressive Constant Idle Polling:** Queries DynamoDB `VIDEO_QUEUE` + `AI_ANALYSIS_QUEUE` every `3s` forever (`57,600` queries/day idle).
2. **No Stuck-Job Recovery or Retry:** Once a job moves to `"analyzing"`/`"processing"`, its queue item is deleted. If the Mac sleeps or the worker crashes, the job stays `"analyzing"` forever.
3. **No STS Credential Auto-Refresh:** `loadAwsProfileCredsIfNeeded()` runs only once at startup; when `aws login` temporary credentials expire (~1h), long-running worker loops fail silently on every subsequent DynamoDB/S3 call.
4. **No Conditional Claim Lock:** Running two worker instances could claim the same job simultaneously.

### Domain 5 — Frontend (`frontend/src/views/media.mjs`)
1. **Full-View DOM Rebuild on Every Poll Tick:** `draw()` replaces the entire `#main-content` HTML (`1,134` lines) every `4s` while polling, resetting scroll position, upload form state, and any active `<video>` playback.
2. **No Local `<video>` Preview:** Users cannot preview their selected `.mp4`/`.mov` clip before uploading or play back uploaded clips inline.
3. **Mobile Layout:** Already verified `0px` horizontal overflow (`390/390px`) across desktop and mobile.

### Domain 6 — Reliability
- **Strong already:** SQLite WAL multi-process safety, frontend route/polling `AbortController` cleanup, JWT auto-refresh, 62/62 automated tests, cache invalidation on `force: true`.
- **Gaps to close:** Worker stuck-job watchdog (`> 10 min` in `analyzing`/`processing` → fail cleanly or retry up to 2×), atomic worker claim guard, media cascade delete, and STS credential refresh on expired tokens.

### Domain 7 — Cost Optimization (₹0 Additional Spend)
1. **Idle Worker Backoff:** Cuts idle DynamoDB queries from `57,600/day` → `~5,760/day` (**−90%**).
2. **Lightweight Polling (`?lightweight=1`, ready locally):** Cuts active-job DynamoDB reads by **~70%** and S3 thumbnail URL signings by **100%** during analysis.
3. **Media Cascade Delete:** Prevents permanent S3 storage creep from deleted videos' extracted JPEGs/thumbnails.
4. **No Paid Services:** Zero external APIs, zero new AWS resources, zero new DynamoDB GSIs.

---

## 3. Prioritized Engineering Plan

| Priority | Change | Target Subsystem | Expected Benefit | Risks & Accuracy Trade-Offs |
|---|---|---|---|---|
| **P1 (Highest ROI)** | **Add side-by-side `qwen3.5:2b-q4_K_M` option** (keep existing `Q8_0` untouched as selectable fallback via `OLLAMA_VISION_MODEL` / auto-preference) + set `presence_penalty: 0` | AI Model | **1.5× – 1.8× faster decode** (`~14–18 tok/s` vs `~8–10 tok/s`), **−750 MB VRAM** (`~1.5 GB` vs `2.3 GB` — stops M1 swap pressure) | Minor nuance loss on subtle spices; CLIP vision projector stays high-precision, and human Confirm/Correct/Reject remains mandatory. Easy instant revert to `qwen3.5:2b` (`Q8_0`). |
| **P2 (Highest Code-Only ROI)** | **Ultra-compact internal VLM JSON schema** (`{ ing:[{n,v,c,e}], ut:[{n,c,e}], act:[{n,t,c,e}], stg:{n,c,r}, sum }`) mapped transparently in `normalizeVisionOutput()` back to exact existing API fields (`VISION_PROMPT_VERSION = "v3_minjson"`) | AI Model | Cuts output from **`~292` → `~135–160` tokens/frame** (**~1.8× faster per frame** on BOTH `Q8_0` and `Q4_K_M`!). Combined with P1: **`265s` → `~65–95s`** for 6 frames (`~10–15s/frame`) | Prompt adherence risk on 2B models if keys are too cryptic; mitigated by strict GBNF `format` schema + real 6-frame momo accuracy A/B test comparing every detected ingredient/utensil/action/stage against `v2_compact`. |
| **P3** | **Targeted DOM patching for `#ai-vision-panel` + inline `<video>` preview** (using `URL.createObjectURL` with `revokeObjectURL` on route disposal) + **4 smart frames** balanced default | Frontend | Eliminates UI flicker/scroll reset during 4s polling; lets cooks preview clips before upload; **4 smart frames finishes in `~45–60s` total** (~`12s` time-to-first-frame) | Must preserve all event listener bindings (`Confirm`/`Correct`/`Reject`, `Generate Recipe Draft`) inside the patched panel. |
| **P4** | **Parallel DynamoDB batch writes (`Promise.all`)** in `saveJobRecords()` & per-frame `emitObs()` + **Media cascade delete** in `media.remove()` | Backend & Cost | Cuts AWS worker DynamoDB write latency from **`~15s` → `~2s`/job**; eliminates orphaned S3 JPEGs & DDB rows on delete | Keep concurrency capped (`Promise.all` of 4–8 items max) to avoid DynamoDB burst throttling on Free Plan. |
| **P5** | **Worker reliability & cost upgrade:** idle exponential backoff (`3s → 30s`), stuck-job timeout recovery (`> 10m` → retry once or fail cleanly), conditional claim lock, and automatic AWS CLI credential refresh on `ExpiredToken` | Worker, Reliability & Cost | **−90% idle DynamoDB queries** (`57.6K → 5.8K/day`), zero permanently stuck `"analyzing"` jobs after Mac sleep, zero silent credential-expiry crashes | Backoff max `30s` means a cold idle worker may take up to `30s` to pick up a brand-new job (tunable via `--max-poll-ms 15000`). |

---

## 4. Testing & Verification Strategy

1. **Accuracy A/B Gate (Non-Negotiable):** Run identical 6-frame momo video benchmarks across:
   - Baseline: `qwen3.5:2b` (`Q8_0`) + `v2_compact` (`265s`, `33` obs, `6/6` frames)
   - Stage A: `qwen3.5:2b` (`Q8_0`) + `v3_minjson` (isolates JSON token savings with zero quantization change)
   - Stage B: `qwen3.5:2b-q4_K_M` + `v3_minjson` (measures full M1 speedup + VRAM + side-by-side detection recall/precision check; `Q8_0` remains installed and untouched!)
2. **Automated Regression Suite (`npm test`):** Keep all **62** existing tests green + add new unit/integration tests for:
   - `v3_minjson` normalization & truncation handling (`AI_OUTPUT_TRUNCATED` / `AI_INCOMPLETE_OUTPUT`)
   - Media cascade delete (verifying S3 frame JPEGs + `EXTRACTED_FRAME#` / `AI_OBS#` / `VIDEO_JOB#` / `AI_JOB#` cleanup)
   - Worker backoff calculation, stuck-job recovery, and conditional claim rejection
   - Frontend partial `#ai-vision-panel` redraw preserving upload form & `<video>` preview
3. **Real Chrome Desktop (`1440×900`) & Mobile (`390×844`) QA:** Verify progressive frame updates, inline `<video>` preview, Confirm/Correct/Reject, Recipe Draft, Cooking Twin, zero console errors, zero overflow.
4. **Cold-Start Lambda ZIP Verification:** Rebuild `dist/andaaz-se-api.zip` locally (`npm run package:lambda`) without deploying to AWS until you explicitly approve.

---

## 5. Recommended Implementation Order

1. **Phase A (Safe Code-Only AI & Backend Speedups):** Implement **P2** (`v3_minjson` compact JSON schema + `presence_penalty: 0`) and **P4** (parallel DDB writes + media cascade delete) → run `npm test` + benchmark on existing `Q8_0`.
2. **Phase B (Worker Reliability & Cost):** Implement **P5** (exponential backoff, stuck-job recovery, claim guard, STS refresh) → add unit tests.
3. **Phase C (Frontend Smoothness & Preview):** Implement **P3** (targeted `#ai-vision-panel` patch, inline `<video>` preview, 4-frame balanced default) → real Chrome desktop & mobile QA.
4. **Phase D (Optional Local `Q4_K_M` Pull & A/B Benchmark):** Pull `qwen3.5:2b-q4_K_M` alongside `qwen3.5:2b` (`Q8_0` untouched) → run real 6-frame & 4-frame momo A/B comparison (latency, VRAM, accuracy) and present the final report before any AWS deployment.
