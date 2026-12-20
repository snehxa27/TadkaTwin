# Andaaz Se

> **"Recipes tell you what to cook. Andaaz Se teaches you how your family cooks."**

**Andaaz Se** is an evidence-backed Indian family-cooking intelligence platform built with zero external npm runtime dependencies and zero paid AI APIs. It preserves family cooking instinct — *mutthi bhar*, *ek vati*, *fodni*, and *tel chhodna* — through visual family cookbooks, interactive cooking sessions, out-of-band local video AI analysis (`qwen3.5:2b` via Ollama), and the flagship **Personal Cooking Twin**.

---

## Main Features

- **Personal Cooking Twin (`#/twin`)** — Compare two cooks preparing the same dish side by side across cooking sequence, heat control, utensils, ingredients, sensory cues, and missing evidence, with transparent deterministic coaching and honest uncertainty disclosures.
- **Visual Family Cookbook (`#/recipes`)** — Image-led recipe cards, collections, favorites, serving scaling that preserves family measurements (*andaaz*), and evidence-backed recipe creation from confirmed video observations.
- **Interactive Cooking Studio (`#/sessions`)** — Guided step-by-step cooking workspace with live per-stage timers, ingredient checklists, sensory cue checkpoints, evidence timelines, and direct video upload/analysis (`#/media/video`).
- **Evidence-Backed Local Video AI (`scripts/video-worker.mjs`)** — Out-of-band frame extraction (`AVFoundation` / `FFmpeg`) and local Ollama `qwen3.5:2b` vision analysis with mandatory human Confirm / Correct / Reject verification.
- **Kitchen Help Companion (`#/help`, `#/dadi-dictionary`)** — Dish-specific **Recipe Rescue**, Indian pantry **Ingredient Substitutions**, common kitchen Q&A, and the searchable **Dadi Dictionary**.
- **Personal Cooking Identity (`#/settings`, `#/cooking-dna`, `#/gestures`)** — Cook profile, saved recipes, cooking history, family reference patterns, Cooking DNA tendencies, and density-aware Gesture-to-Quantity estimation.

---

## Architecture Overview

```mermaid
flowchart LR
    UI["Frontend Web App\n(Native ESM, Dark Editorial UI)"] -->|HTTPS + JWT| APIGW["API Gateway HTTP API v2.0\n(andaaz-se-http-api)"]
    UI -.->|Direct SigV4 Presigned PUT/GET| S3["Amazon S3\n(andaazse7319)"]
    APIGW --> Lambda["AWS Lambda (index.mjs -> src/app.mjs)\n79 Routes, Auth, Validation, Cooking Twin"]
    Lambda --> DDB[("Amazon DynamoDB\nAndaazSeData (pk / sk)")]
    Worker["Local Video & AI Worker\n(scripts/video-worker.mjs)"] -->|Poll & Save Evidence| DDB
    Worker -->|Download Video & Upload Frames| S3
    Worker --> Ollama["Local Ollama qwen3.5:2b\n(v4.1_grounded, ₹0)"]
```

- **Serverless AWS API:** API Gateway HTTP API (`andaaz-se-http-api`) + AWS Lambda (`andaaz-se-api`) + DynamoDB (`AndaazSeData`, `pk`/`sk`) + S3 (`andaazse7319`) in `us-east-1`.
- **Local Development Mode:** Built-in SQLite/JSON local store (`.local-data/`) and local media storage (`.local-storage/`) let the full stack run completely offline.
- **Honest AI Boundary:** Neural vision (`qwen3.5:2b`) runs out-of-band in the local worker; Cooking Twin alignment, Gesture-to-Quantity, Stage Recognition, and Recipe Rescue are transparent deterministic rule engines.

---

## Technology Stack

- **Backend:** Node.js `>=20` Native ESM (`0` external npm dependencies), HS256 JWT + `scrypt` password hashing, pure-Node AWS SigV4 client (`DynamoDB` + `S3`).
- **Frontend:** Native ES Modules, HTML5, CSS3 Custom Properties (dark charcoal `#171615` + warm ivory `#F5F0E8` + burnt orange `#D97736`), local editorial dish photography (`frontend/assets/dishes/`), zero build step.
- **Video & Vision Worker:** macOS `AVFoundation` / `FFmpeg` frame extraction + local Ollama `qwen3.5:2b` (`Q8_0`, Apache 2.0).
- **Testing:** Built-in `node:test` runner covering backend unit/API/E2E/security/intelligence/video suites and frontend/full-stack journey tests.

---

## Folder Structure

```text
andaaz-se-api/
├── index.mjs                  # AWS Lambda entry point
├── package.json               # npm scripts & Node engine config
├── .env.example               # Environment variable template
├── src/                       # Backend API, auth, DB adapters, intelligence & video modules
├── frontend/                  # Web application (HTML, CSS, ESM views, dish photos, static server)
│   └── assets/dishes/         # High-resolution Maharashtrian editorial food photography
├── test/                      # Backend unit, API, E2E, security, intelligence & vision tests
├── scripts/                   # Local dev runner, video/AI worker, vision evaluator & AWS tools
│   └── aws/                   # Lambda packager and read-only AWS smoke test
├── docs/                      # Structured engineering documentation
│   ├── architecture/          # System, multimodal & AI vision architecture
│   ├── api/                   # 79-route API documentation & frontend-to-API mapping
│   ├── aws/                   # AWS deployment guide, checklist & connection diagnosis
│   ├── ai-ml/                 # Cooking intelligence specs, video processing & mission reports
│   ├── frontend/              # Frontend architecture & progress
│   ├── testing/               # Test, QA, E2E, stability & regression reports
│   └── project/               # Security audit, known limitations, status & submission docs
├── reports/                   # Benchmarks, model evaluations & deployment audit records
│   ├── benchmarks/            # Hardware & inference performance benchmarks
│   ├── evaluations/           # Model & Phase 2 visual AI evaluations
│   └── deployment/            # Live AWS deployment & readiness reports
└── demo/                      # Presentation scripts
    └── scripts/               # Live 5-minute demo walkthrough script
```

---

## Local Development

Requires **Node.js >= 20** (no `npm install` needed).

```bash
# 1. Copy optional env templates (defaults work out of the box for local mode)
cp .env.example .env
cp frontend/.env.example frontend/.env

# 2. Run both backend (:3000) and frontend (:5173) together
npm run dev:all
```

Or start each server individually:

```bash
npm start                 # Backend API on http://127.0.0.1:3000
npm run frontend:start    # Frontend app on http://127.0.0.1:5173
```

Open **`http://127.0.0.1:5173/`** for the landing showcase or **`http://127.0.0.1:5173/#/twin`** for the flagship Personal Cooking Twin experience.

---

## AI Worker Instructions

The out-of-band video frame extraction and Ollama `qwen3.5:2b` vision worker runs separately from the API request path:

```bash
# Ensure Ollama is running with qwen3.5:2b pulled
ollama list

# Local storage mode
npm run worker:video

# AWS-backed mode (connects directly to DynamoDB AndaazSeData & S3 andaazse7319)
STORAGE_BACKEND=dynamodb AWS_PROFILE=andaaz-se-api AWS_REGION=us-east-1 \
  DYNAMODB_TABLE=AndaazSeData S3_BUCKET=andaazse7319 npm run worker:video
```

---

## AWS Setup References

- **Region:** `us-east-1` · **Lambda:** `andaaz-se-api` · **API Gateway:** `andaaz-se-http-api` · **DynamoDB:** `AndaazSeData` (`pk`/`sk`) · **S3:** `andaazse7319`
- Package Lambda ZIP locally: `npm run package:lambda` (outputs `dist/andaaz-se-api.zip`)
- Run read-only AWS smoke test: `API_URL=https://<api-id>.execute-api.us-east-1.amazonaws.com npm run test:aws-smoke`
- Full deployment & safety guides live in [docs/aws/AWS_DEPLOYMENT.md](docs/aws/AWS_DEPLOYMENT.md) and [docs/aws/AWS_INTEGRATION_CHECKLIST.md](docs/aws/AWS_INTEGRATION_CHECKLIST.md).

---

## Testing

```bash
npm test                  # Run full backend + frontend + full-stack suite (69 tests)
npm run test:backend      # Backend suites only
npm run test:frontend     # Frontend unit & UI regression suite
npm run test:fullstack    # End-to-end Journeys A–D & dual-server startup
npm run test:security     # Auth, isolation, rate-limiting & input hardening
```

---

## Documentation Index

### Architecture & API
- [Backend Architecture](docs/architecture/ARCHITECTURE.md)
- [Multimodal Evidence Architecture](docs/architecture/MULTIMODAL_ARCHITECTURE.md)
- [AI Vision Architecture](docs/architecture/AI_VISION_ARCHITECTURE.md)
- [Frontend Architecture](docs/frontend/FRONTEND_ARCHITECTURE.md)
- [API Documentation (79 Routes)](docs/api/API_DOCUMENTATION.md)
- [Frontend-to-API Mapping](docs/api/FRONTEND_API_MAPPING.md)

### AI / ML & Cooking Intelligence
- [Cooking Intelligence Specification](docs/ai-ml/COOKING_INTELLIGENCE.md)
- [AI Vision Implementation Report](docs/ai-ml/AI_VISION_IMPLEMENTATION_REPORT.md)
- [Video Processing Engine Report](docs/ai-ml/VIDEO_PROCESSING_REPORT.md)
- [Evidence-Backed Recipe Intelligence](docs/ai-ml/MISSION_17_RECIPE_INTELLIGENCE_REPORT.md)
- [Personal Cooking Twin MVP Report](docs/ai-ml/MISSION_18_COOKING_TWIN_REPORT.md)

### AWS & Operations
- [AWS Deployment Guide](docs/aws/AWS_DEPLOYMENT.md)
- [AWS Integration Checklist](docs/aws/AWS_INTEGRATION_CHECKLIST.md)
- [AWS Connection Diagnosis](docs/aws/AWS_CONNECTION_DIAGNOSIS.md)
- [Live AWS Deployment Report](reports/deployment/AWS_DEPLOYMENT_REPORT.md)
- [AWS Deployment Readiness Report](reports/deployment/AWS_DEPLOYMENT_READINESS_REPORT.md)

### Benchmarks, Evaluations & Testing
- [Performance Engineering Audit](reports/benchmarks/PERFORMANCE_ENGINEERING_AUDIT.md)
- [AI Model Benchmark](reports/benchmarks/AI_MODEL_BENCHMARK.md)
- [AI Inference Comparison Report](reports/benchmarks/AI_INFERENCE_COMPARISON_REPORT.md)
- [Local AI Model Evaluation](reports/evaluations/MODEL_EVALUATION.md)
- [Nemotron 3 Nano Omni Evaluation](reports/evaluations/NEMOTRON_EVALUATION_REPORT.md)
- [Phase 2 Visual AI Final Report](reports/evaluations/PHASE_2_VISUAL_AI_FINAL_REPORT.md)
- [Final Regression Report](docs/testing/FINAL_REGRESSION_REPORT.md)
- [Full Website QA Report](docs/testing/FULL_WEBSITE_QA_REPORT.md)
- [User Journey Test Report](docs/testing/USER_JOURNEY_TEST_REPORT.md)

### Project Governance & Demo
- [Known Limitations & Honest Boundaries](docs/project/KNOWN_LIMITATIONS.md)
- [Security Audit Report](docs/project/SECURITY_AUDIT.md)
- [Hackathon Submission Checklist](docs/project/SUBMISSION_CHECKLIST.md)
- [Live Demo Script](demo/scripts/DEMO_SCRIPT.md)
