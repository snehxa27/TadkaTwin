# Andaaz Se — Hackathon Live Demo Script (~5 Minutes)

## 1-Minute Pre-Demo Checklist
1. Confirm AWS auth & Ollama:
   ```bash
   aws sts get-caller-identity --profile andaaz-se-api --region us-east-1
   ollama list   # qwen3.5:2b present
   ```
2. Confirm services are running (zero duplicates):
   - **Frontend (`http://127.0.0.1:5173`)** in **AWS API mode** (`https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com`)
   - **AWS Video & AI Worker** (`STORAGE_BACKEND=dynamodb AWS_PROFILE=andaaz-se-api npm run worker:video` — runs `v4.1_grounded` + `qwen3.5:2b` and auto-refreshes STS tokens)
3. Keep the `bread puff` clip (`7.6 MB`, `118.36s`) ready, with the pre-analyzed AWS video (`med_096b1504de5245`) already persisted in DynamoDB + S3 so judges see instant frame-linked evidence without waiting 3 minutes for M1 GPU inference.

---

## Live Judge Walkthrough

### 1. The Problem & Hook (0:00 – 0:40)
- **Screen:** Landing Page (`#/`) → Sign in (or open Home `#/home`).
- **Say:** *"Recipes tell you what to cook. Andaaz Se teaches you how your family cooks. Indian family recipes depend on intuition — 'ek chutki hing', 'tel chhodna' — not static gram tables. Generic AI hallucinates fake quantities and invents ingredients from video titles. Andaaz Se combines grounded local multimodal vision (`qwen3.5:2b` for ₹0) with a serverless AWS backend (`API Gateway + Lambda + DynamoDB + S3`) and a human-in-the-loop Personal Cooking Twin."*

### 2. AWS Video Upload & Two-Stage Frame Extraction (0:40 – 1:25)
- **Screen:** **Cook Now → Upload Cooking Video** (`#/media/video`).
- **Show:**
  - Direct browser-to-S3 SigV4 presigned upload into `andaazse7319` + DynamoDB job tracking in `AndaazSeData`.
  - Out-of-band frame extraction (`AVFoundation`/`FFmpeg`) keeping heavy video decoding outside Lambda's 15s / 256 MB path.
  - Click a timestamped frame thumbnail to open the **Frame Inspector** modal.

### 3. Real Grounded AI Vision (`v4.1_grounded` on Qwen 3.5:2B) (1:25 – 2:20)
- **Screen:** **AI Video Analysis** panel on `#/media/video`.
- **Point out:**
  - Real neural inference on **local Ollama `qwen3.5:2b`** (`₹0` cloud GPU cost).
  - **Honest separation of evidence:** On-screen captions like `"Bread Puff"` and `"Ghee"` appear in the dedicated **On-Screen Text / Label Evidence (not visually confirmed)** banner — never falsely presented as 95% visual ingredients.
  - **Calibrated honesty:** Ambiguous foods (like pale chopped chunks) show **Partially visible** / **Uncertain — verify**, never fake `99%` certainty.
  - Mention measured `v4.1_grounded` progress on our 15-frame ground-truth benchmark: utensil recall jumped `16.7% → 75.0%` (`100%` precision across `kadhai`, `wooden spatula`, `rolling pin`, `slotted skimmer`, `serving platter`), stage accuracy hit **`100%` (`6/6`)**, and overall F1 rose `0.545 → 0.781`.

### 4. Human Trust Gate → Evidence-Backed Recipe (2:20 – 3:30)
- **Screen:** **Frame-Linked Evidence & Verification** → **Generate Recipe Draft** (`#/recipes/new`) → **My Recipes** (`#/recipes`).
- **Action:**
  - **Confirm** valid observations (`plate`, `spoon/spatula`, `cooking`), **Correct** an ambiguous detection (e.g., `potatoes` → `boiled aloo`), and **Reject** any unwanted prediction.
  - Click **Generate Recipe Draft**: show that **only** confirmed/corrected observations enter the recipe, rejected/unverified items stay excluded, and numeric quantities start blank (`By taste`) with an explicit prompt for the cook to enter exact or family *andaaz* units (`1 steel katori`, `1 chutki`).
  - Click **Publish Family Recipe** → view in **My Recipes** with its `Video-Backed` provenance badge and frame timestamps.

### 5. Flagship Differentiator: Personal Cooking Twin (3:30 – 4:35)
- **Screen:** **Cooking Twin** (`#/twin`).
- **Show:**
  - **Reference Cooking Pattern** (e.g., *Sunita Aaji*): captures heat preference, stage sequence, durations, family measurements, and sensory cues.
  - **Cross-Cook Compare**: compares a learner's session side-by-side with **Alignment Score**, **Deterministic Rule Engine (`aiModelUsed: false — Not AI`)** transparency badge, matching techniques, sequence & proportion diffs, conflict detection, and actionable evidence-linked guidance.
  - Point out **Kitchen Help** (`#/help`) for **Dadi Dictionary** and **Recipe Rescue** as quick supporting tools.

### 6. Architecture & Honest Impact Close (4:35 – 5:00)
- **Say:** *"Zero external npm dependencies, ₹0 paid API spend, 67/67 automated tests passing, live AWS serverless backend (`API Gateway + Lambda + DynamoDB + S3`), real local multimodal AI with strict human verification, and a reusable ground-truth benchmark proving every improvement with measured precision and recall."*
