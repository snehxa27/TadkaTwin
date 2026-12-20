# Andaaz Se — AI Model Benchmark (Apple M1, 8 GB RAM, ₹0 Budget)

**Hardware:** Apple M1 · **8 GB Unified Memory** · macOS · 31 GB free disk  
**Test Input:** Real `7.95 MB` (`8,336,205` bytes) momo chutney cooking video (`53.767s`, `480×854`, `30 fps`), extracted into 11 JPEG frames (`256px` thumbnails for VLM input).

---

## 1. Vision Model Comparison

| Model | Parameters / Quant | Memory Needed | Runs on M1 8 GB? | Measured Latency / Frame | Measured Accuracy on Momo Video | Decision |
|---|---|---|---|---|---|---|
| **NVIDIA Nemotron 3 Nano Omni** | 31.6B MoE (3.2B active) · BF16 / FP8 / NVFP4 | 62 GB / 33 GB / 21 GB | **NO** | N/A locally | Target enterprise omni model; requires GPU server / vLLM / NIM | **Provider adapter implemented** (`nemotron_omni` via `NEMOTRON_API_URL`) |
| **Ollama `qwen3.5:2b`** | 1.9B LLM + 331M CLIP Vision · `Q8_0` | **2.3 GB GPU VRAM** (`100% GPU`) | **YES** (comfortable) | **24s–69s/frame** (GBNF 2-frame warm: `24.0s`; 6-frame run avg: `58.2s/frame`) | Real detections: `tomatoes`, `onions`, `chili sauce`, `garlic cloves`, `tray`, `spoon`, `glass bowl`, `plate`, `knife`, `mixing [2-frame]`, `cooking`. Some 2B misclassifications (`pancakes`/`shrimp` on pleated momos) cleanly surfaced as `partial` and fixable via user verification | **SELECTED ACTIVE LOCAL MODEL (₹0, Apache 2.0)** |

---

## 2. Measured `qwen3.5:2b` Benchmarks (Actual Live Runs)

| Run | Mode | Image Size | `num_ctx` / `num_predict` | Wall Time | Breakdown (`ollama ps` / API) |
|---|---|---|---|---|---|
| **Benchmark 1 (3 single frames)** | Free-form JSON | `320×569` | `4096` / `420` | `51.3s – 59.4s` / frame | `2.3 GB` `100% GPU`, `339–420` eval tokens |
| **Benchmark 2 (2-frame temporal, GBNF Schema)** | 2 consecutive frames (`00:10.0` → `00:15.0`) | `224×398` | `1536` / `280` | `36.8s` cold (**`24.0s` warm**) | `load=5.1s`, `promptEval=3.0s`, `eval=21.1s` (`155` tokens) |
| **Full Phase 2 E2E Run (6-frame sample)** | 2-frame temporal + GBNF | `256×455` | `1536` / `320` | `323.4s` total (`58.2s` avg on 3 valid frames) | `2.3 GB` `100% GPU`, Node RSS **`16 MB`**; 3 of 6 frames hit `320`-token JSON truncation and were skipped gracefully via `frameWarnings` |

### Key Hardware Lesson on 8 GB M1
- Running Headless Chrome (~1.2 GB RAM) simultaneously with `qwen3.5:2b` (2.3 GB VRAM) caused unified-memory swapping and a 180s timeout on a frame.
- Running the out-of-band worker (`scripts/video-worker.mjs`) cleanly decoupled from heavy browser sessions keeps `qwen3.5:2b` at **2.3 GB `100% GPU`** with **16 MB** Node RSS and zero OOM crashes.

---

## 3. Free Speech Recognition Options (Marathi / Hindi / English)

| Option | Size / RAM on M1 8 GB | Marathi / Hindi / English | Local Machine Status |
|---|---|---|---|
| **`whisper.cpp` (`ggml-small.bin`)** | ~466 MB disk / ~850 MB RAM (Metal GPU) | Native multilingual + Hinglish code-switching | **`whisper-cli` already installed** (`/opt/homebrew/bin/whisper-cli`); adapter implemented in [src/ai/speechProvider.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/speechProvider.mjs); awaits free `ggml-small.bin` download |
| **`mlx-whisper` (`whisper-small`)** | ~500 MB unified memory | Native multilingual | Supported via Apple `mlx` (0.32.0 already installed) |
| **AI4Bharat `IndicConformer`** | ~600M params (PyTorch MPS) | Strongest Indian regional accuracy | Heavier PyTorch dependency; better suited for future dedicated worker |
