# Andaaz Se — Backend Architecture

## System Overview

```mermaid
flowchart TD
    Client["Web / Mobile Client"] -->|HTTPS| APIGW["API Gateway HTTP API v2.0\n(andaaz-se-http-api)"]
    Client -.->|Direct SigV4 Presigned PUT/GET| S3["Amazon S3\n(andaazse7319)"]
    APIGW --> Lambda["AWS Lambda (Node.js ESM)\n(andaaz-se-api / index.mjs)"]
    Lambda --> App["src/app.mjs\nRouter, Auth, Validation, Rate Limit, Error Boundary"]
    App --> Modules["11 Domain Modules (src/modules/*)"]
    Modules --> Store{"Store Factory (src/db/index.mjs)"}
    Store -->|dynamodb| DDB["Amazon DynamoDB (AndaazSeData)\nKeys: pk (S) + sk (S) via SigV4 + fetch"]
    Store -->|local| LocalDB["Local Store (.local-data/andaazse.json)\nMirrors pk/sk single-table access"]
    Modules -->|Pure-Node SigV4| S3
    Lambda --> CW["CloudWatch Logs\n(/aws/lambda/andaaz-se-api)"]
```

## Module Map

- **`index.mjs`** — AWS Lambda entry point (`export const handler`, `export { createApp }`). Preserves original `GET /` response.
- **`src/app.mjs`** — Route compiler, stage prefix stripper, CORS & security headers, rate limiter, safe `decodeURIComponent`, error boundary.
- **`src/server.mjs`** — Local Node HTTP adapter (`createLocalServer` + testable `handleNodeHttp`) converting Node HTTP requests/binary streams into API Gateway v2.0 events.
- **`src/aws/sigv4.mjs`** — Zero-dependency AWS Signature Version 4 request signer (for DynamoDB) and S3 presigned URL generator (`PUT` & `GET` with STS session token support).
- **`src/db/`** — `index.mjs` (store factory + shared `stripDbKeys`), `dynamoStore.mjs` (dynamic Lambda credential resolution, AttributeValue marshalling, safe error/throttling handling), `localStore.mjs` (atomic JSON-file or in-memory `pk`/`sk` store).
- **`src/lib/`** — `auth.mjs` (`scrypt` + timing-equalized `dummyPasswordVerify`, HS256 JWT with `exp`/`nbf`/size/type checks), `validate.mjs`, `errors.mjs`, `http.mjs`, `rateLimit.mjs`.
- **`src/data/`** — Curated datasets: `dadiSeed.mjs`, `gestureCatalog.mjs`, `rescuePlaybook.mjs`.
- **`src/modules/`** — `auth.mjs`, `recipes.mjs`, `sessions.mjs`, `stages.mjs`, `frames.mjs` (includes Evidence Timeline), `media.mjs`, `dadiDictionary.mjs`, `gestureIntelligence.mjs`, `cookingDna.mjs`, `cookingTwin.mjs` (includes Reference Patterns & cross-cook comparison), `recipeRescue.mjs`.

---

## DynamoDB Single-Table Schema (`AndaazSeData`)

- **Partition Key:** `pk` (String)
- **Sort Key:** `sk` (String)
- **GSIs Required for MVP:** **None** (stays strictly within AWS Free Plan / existing table definition).

| Entity | `pk` | `sk` | Primary Operations |
|---|---|---|---|
| Email lock | `EMAIL#<emailLower>` | `PROFILE` | Conditional `PutItem` (`ifNotExists`), `GetItem` |
| User profile | `USER#<userId>` | `PROFILE` | `GetItem`, `PutItem` |
| Cooking DNA | `USER#<userId>` | `COOKING_DNA` | `GetItem`, `PutItem` |
| Recipe (full) | `RECIPE#<recipeId>` | `META` | `GetItem`, `PutItem`, `DeleteItem` |
| User recipe index | `USER#<userId>` | `RECIPE#<recipeId>` | `Query` (`begins_with(sk, "RECIPE#")`) |
| Session (full) | `SESSION#<sessionId>` | `META` | `GetItem`, `PutItem`, `DeleteItem` |
| User session index | `USER#<userId>` | `SESSION#<createdAt>#<sessionId>` | `Query` (reverse chronological + DNA recompute) |
| Session stage | `SESSION#<sessionId>` | `STAGE#<001>#<stageId>` | `Query` ordered stages |
| Evidence frame | `SESSION#<sessionId>` | `FRAME#<tsPadded>#<frameId>` | `Query` chronological frames & timeline |
| Media (full) | `MEDIA#<mediaId>` | `META` | `GetItem`, `PutItem`, `DeleteItem` |
| User media index | `USER#<userId>` | `MEDIA#<createdAt>#<mediaId>` | `Query` |
| Rescue event | `RESCUE#<rescueId>` | `META` | `GetItem`, `PutItem` |
| User rescue index | `USER#<userId>` | `RESCUE#<createdAt>#<rescueId>` | `Query` (history, timeline, DNA `rescueSuccessRate`) |
| Twin Reference Pattern | `TWIN_PATTERN#<patternId>` | `META` | `GetItem`, `PutItem`, `DeleteItem` |
| User pattern index | `USER#<userId>` | `TWIN_PATTERN#<createdAt>#<patternId>` | `Query` |
| Custom Dadi term | `DADI#TERM` | `TERM#<termId>` | `Query` (merged with curated seed) |

---

## Personal Cooking Twin Comparison Architecture

1. **Capture Reference Pattern:** Freezes a completed cook's session stages, evidence frame cues, and Cooking DNA into a portable `stageSignatures[]` document (`TWIN_PATTERN#<patternId>`).
2. **Cross-Cook Comparison (`compareSessionToReference`):** Deterministic weighted scoring:
   - **Timing Alignment (40%):** Compares learner's elapsed/actual duration per stage against reference cook's duration (±15% tolerance band).
   - **Sensory Cue Alignment (40%):** Checks coverage of reference cook's `keySensoryCues` against learner's `confirmedCues` + evidence frame `visualCues`.
   - **Heat & Technique (20%):** Compares heat levels (`off`..`high` rank) minus penalties for warning visual cues (`charred_spots`, `curdled_texture`) and rescue interventions.
3. **Explainability:** Returns exact score breakdown, per-stage verdicts (`on_pace`, `too_fast`, `too_slow`, `in_progress`, `not_started`), missing cues, and prioritized coaching guidance (`aiModelUsed: false`).

---

## S3 Key Layout (`andaazse7319`)

```text
users/{userId}/images/{mediaId}.{jpg|png|webp}
users/{userId}/videos/{mediaId}.{mp4|mov|webm}
```

User-supplied filenames are stored only as metadata and never interpolated into S3 keys or local filesystem paths.
