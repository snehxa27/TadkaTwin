# NVIDIA Nemotron 3 Nano Omni — Evaluation Report

**Date:** 2026-12-19  
**Target Machine:** Apple M1, **8 GB Unified Memory**, 31 GB free disk, macOS  
**Budget Constraint:** **₹0** (zero paid APIs, zero GPU rentals, zero cloud inference charges)

---

## 1. Official Model Findings (NVIDIA Nemotron 3 Nano Omni)

- **Model Family:** `nvidia/Nemotron-3-Nano-Omni-30B-A3B-Reasoning-BF16` (plus FP8 and NVFP4-QAD quantizations on Hugging Face under `nvidia/`).
- **Architecture:** Hybrid **Mamba-2 + Transformer Mixture-of-Experts (MoE)** — **~31.6B total parameters** (~3.2B–3.6B active per token), paired with a **C-RADIO vision encoder** (images/OCR/3D video) and a **Parakeet audio/speech encoder** (up to 1M token context, 256k typical default).
- **Supported Runtimes:** `vLLM` (`>=0.12.0` with `nano_v3_reasoning_parser.py`), NVIDIA NIM containers (`nvcr.io/nim/nvidia/...`), Hugging Face `transformers`, and Ollama quantized builds.

### Actual Memory Requirements vs. Our Hardware
Because MoE architectures must keep **all 31.6B expert weights resident in memory** even when only ~3.2B parameters activate per token:

| Precision | Memory Required (VRAM / Unified RAM) | Typical Minimum Hardware | Fits on Mac M1 8 GB? |
|---|---|---|---|
| **BF16** | ~60–66 GB | 1× H100 (80 GB) / H200 | **NO** (~8× over RAM limit) |
| **FP8** | ~33–35 GB | 1× L40S (48 GB) / RTX Pro 6000 | **NO** (~4× over RAM limit) |
| **NVFP4 / 4-bit** | ~21–24 GB | RTX 5090 (32 GB) / 32 GB+ Unified Mac | **NO** (~3× over RAM limit) |

---

## 2. Free Hosted Inference Check

- NVIDIA (`build.nvidia.com`) and OpenRouter (`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`) provide developer-evaluation free tiers, **but**:
  - They require external account creation and API keys, enforce strict rate/credit quotas, and log evaluation telemetry under trial terms.
  - Relying on an external trial key is not a reliable zero-budget local foundation.

---

## 3. Engineering Decision (Provider-Independent Architecture)

1. **Implemented a First-Class `nemotron_omni` Provider Adapter ([src/ai/visionProviders.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/visionProviders.mjs)):**
   - Speaks the exact OpenAI-compatible multimodal `chat/completions` (`image_url: data:image/jpeg;base64,...`) protocol supported by vLLM, NVIDIA NIM, and OpenRouter.
   - Activates automatically with **zero code changes** whenever `NEMOTRON_API_URL` (and optional `NEMOTRON_API_KEY`) is configured in the environment.
   - When unconfigured, honestly reports `available: false` (`AI_PROVIDER_UNAVAILABLE`) — verified in automated tests and live E2E.
2. **Selected Active Local ₹0 Model for Mac M1 8 GB:**
   - **Vision (Ingredients, Utensils, Actions, Stages):** Local **Ollama `qwen3.5:2b`** (`Q8_0`, 1.9B LLM + 331M CLIP vision projector, Apache 2.0, **2.3 GB** active VRAM, `100% GPU` on M1, already installed locally with zero downloads).
   - **Speech (Marathi / Hindi / English):** Local **`whisper.cpp` (`whisper-cli`)** adapter ([src/ai/speechProvider.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/ai/speechProvider.mjs)) — binary already installed at `/opt/homebrew/bin/whisper-cli`, ready as soon as a free GGML model (`ggml-small.bin`, ~466 MB) is placed in `~/.cache/whisper/`. Never fabricates transcripts when weights are absent.
