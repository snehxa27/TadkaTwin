# Andaaz Se — AWS Deployment & Integration Readiness Guide

> **Boundary Guarantee:** Zero live AWS calls, deployments, IAM edits, resource creations, or billing modifications were executed. Everything below is staged locally and ready for your controlled manual approval and execution.

---

## 1. Deployment Artifact Summary

Built and cold-start verified locally via `npm run package:lambda` ([scripts/package-lambda.mjs](file:///Users/sneha/Desktop/andaaz-se-api/scripts/package-lambda.mjs)):

| Field | Value |
|---|---|
| **Artifact Path** | `dist/andaaz-se-api.zip` |
| **Runtime Files Included** | `29` (`index.mjs`, `package.json`, `src/**/*.mjs` excluding `src/server.mjs`, tests, docs, `.env`, `.local-*`, `node_modules`) |
| **Compressed Size** | **`75.09 KB`** (`76,892 bytes`) |
| **Uncompressed Size** | `243.74 KB` |
| **SHA-256** | `f4cf661f8733e17a5f1dc2a86051ed80d32b512f0ede1c321ac5149eaa9c7ffe` |
| **Cold-Start Self-Test** | **PASS** — Extracted into clean temp dir with `AWS_LAMBDA_FUNCTION_NAME=andaaz-se-api`: `GET /` -> `200`, `GET /health` -> `200` (`storageBackend: "dynamodb"`, `keySchema: { partitionKey: "pk", sortKey: "sk" }`, `X-Request-Id` bound to `context.awsRequestId`) |

---

## 2. Resource Compatibility Report

Target region: **`us-east-1`**

| Component | Target Resource | Compatibility Status | Verified Details |
|---|---|---|---|
| **Lambda Runtime** | `andaaz-se-api` | **Compatible (Node.js 20.x / 22.x)** | ESM (`"type": "module"`), `index.mjs` exports `handler(event, context)`, uses built-in `node:crypto` + native `fetch` (zero `node_modules`). |
| **Handler Entry Point** | `index.handler` | **Compatible** | Preserves exact export signature; `X-Request-Id` falls back to `context.awsRequestId` for CloudWatch correlation. |
| **Read-Only `/var/task`** | Lambda FS | **Compatible** | In Lambda (`AWS_LAMBDA_FUNCTION_NAME` set), storage defaults to `dynamodb`, and any fallback local paths resolve under `/tmp/` (never `/var/task`). |
| **API Gateway** | `andaaz-se-http-api` | **Compatible (HTTP API v2.0)** | Normalizes `rawPath`, `rawQueryString`, `queryStringParameters`, `requestContext.http.{method,sourceIp}`, `isBase64Encoded`, and strips non-`$default` stage prefixes automatically. |
| **DynamoDB** | `AndaazSeData` (`pk`, `sk`) | **Compatible (0 GSIs needed)** | Pure-Node SigV4 client ([src/db/dynamoStore.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/db/dynamoStore.mjs)) reads live STS env creds per call, guards `NaN`/`Infinity` -> `NULL`, maps `ThrottlingException`/`ProvisionedThroughputExceededException` to `503 DATABASE_THROTTLED`. |
| **Amazon S3** | `andaazse7319` | **Compatible** | Pure-Node SigV4 presigned `PUT`/`GET` URLs (`X-Amz-Security-Token` included in canonical query) + SigV4 `DELETE` on `DELETE /media/:mediaId` to prevent orphaned S3 storage. |
| **CloudWatch Logs** | `/aws/lambda/andaaz-se-api` | **Compatible** | Unhandled errors emit single-line structured JSON (`level`, `requestId`, `method`, `path`, `message`) with zero secret or stack-trace leaks to clients. |
| **Memory & Timeout** | Recommended: **256 MB / 15s** | **Compatible** | Measured Node RSS is ~51 MB; intelligence calls take <10 µs; `scrypt` password hashing takes ~170 ms at 256 MB. Keep timeout at `15s` (default `3s` is too tight for cold start + DynamoDB retry). |

---

## 3. Migration Plan (Preserving Existing Endpoints)

The earlier Lambda served basic `GET /`, `GET /health`, `GET /recipes`, and `POST /recipes`. The expanded backend delivers all **67 documented routes** while preserving compatibility:

| Existing Endpoint | Behavior After Migration | Migration Note |
|---|---|---|
| `GET /` | **Unchanged** — returns `{ success: true, message: "Andaaz Se API is running!", project: "Andaaz Se", version: "1.0.0" }` | 100% backwards-compatible. |
| `GET /health` | **Enhanced** — returns `{ success: true, data: { status: "ok", storageBackend, infrastructure: { ..., keySchema: { partitionKey: "pk", sortKey: "sk" } } } }` | Public, zero DB calls. |
| `GET /recipes` | **Compatible** — works unauthenticated (returns public recipes) and authenticated (`scope=mine` or `scope=public`), plus filtering (`q`, `ingredient`, `cuisine`, `dishType`, `difficulty`, `tag`). | Existing public callers keep working without changes. |
| `POST /recipes` | **Auth-protected (Security Upgrade)** — requires `Authorization: Bearer <accessToken>` and structured `ingredients[]` + `stages[]`. | Frontend/clients should register/login once via `POST /auth/register` or `POST /auth/login` and attach the Bearer token. Existing items in `AndaazSeData` with unrelated `pk`/`sk` prefixes are untouched. |
| All 63 New Routes | **Additive** — Sessions, Stages, Frames, Observations, Timeline, Media (`prepare-image`/`prepare-video`), Dadi Dictionary, Gesture Intelligence, Stage Recognition, Cooking DNA, Personal Cooking Twin (adapt/predict/reference-patterns/compare), Recipe Rescue. | Require API Gateway catch-all route (`$default` or `ANY /{proxy+}`) pointing to `andaaz-se-api`. |

---

## 4. Required Lambda Environment Variables

Set on `andaaz-se-api` before shifting traffic (never commit secrets to git):

| Variable | Value | Required |
|---|---|---|
| `NODE_ENV` | `production` | Yes |
| `STORAGE_BACKEND` | `dynamodb` | Yes |
| `AWS_REGION` | `us-east-1` | Yes (auto-set by Lambda) |
| `DYNAMODB_TABLE` | `AndaazSeData` | Yes |
| `DDB_PK_ATTR` | `pk` | Yes (default `pk`) |
| `DDB_SK_ATTR` | `sk` | Yes (default `sk`) |
| `S3_BUCKET` | `andaazse7319` | Yes |
| `JWT_SECRET` | Generate with `openssl rand -hex 32` (min 32 chars) | **Mandatory** (fails closed with `500 AUTH_MISCONFIGURED` if missing) |
| `CORS_ORIGIN` | Comma-separated allowed origins, e.g. `https://andaazse.in` | **Recommended** (rejects unlisted browser origins) |
| `MEDIA_PRESIGN_TTL_SECONDS` | `900` (15 min) | Optional |
| `RATE_LIMIT_MAX_REQUESTS` | `120` | Optional |

*(Do NOT set `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` manually in Lambda env vars—Lambda injects short-lived STS role credentials automatically.)*

---

## 5. AWS Security Configuration (For Your Manual Review)

### A. Least-Privilege IAM Policy for `andaaz-se-api` Execution Role

Replace `<ACCOUNT_ID>` with your 12-digit AWS account ID:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CloudWatchLogs",
      "Effect": "Allow",
      "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:us-east-1:<ACCOUNT_ID>:log-group:/aws/lambda/andaaz-se-api:*"
    },
    {
      "Sid": "DynamoDBAndaazSeData",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
        "dynamodb:Scan"
      ],
      "Resource": "arn:aws:dynamodb:us-east-1:<ACCOUNT_ID>:table/AndaazSeData"
    },
    {
      "Sid": "S3UserMediaScoped",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::andaazse7319/users/*"
    }
  ]
}
```

### B. S3 Bucket (`andaazse7319`) Security & CORS

- Keep **Block All Public Access = ON**.
- Set S3 CORS to allow browser direct uploads from your frontend origin only:
```json
[
  {
    "AllowedHeaders": ["Content-Type"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedOrigins": ["https://<your-frontend-domain>"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```
- Optional cost safeguard: Add an S3 Lifecycle Rule to abort incomplete multipart uploads after `1` day.

### C. API Gateway (`andaaz-se-http-api`) Throttling

- Enable stage throttling (e.g., **Rate limit: `20` req/s**, **Burst: `40` req**) to enforce distributed rate limiting across Lambda instances and protect your Free Plan / credits from traffic spikes.

---

## 6. Step-by-Step Deployment Instructions (Manual Approval Required)

```bash
# Step 1: Backup the currently deployed Lambda code & publish a rollback version first!
aws lambda get-function --function-name andaaz-se-api --region us-east-1 \
  --query 'Code.Location' --output text | xargs -I{} curl -s -o dist/previous-lambda-backup.zip "{}"
aws lambda publish-version --function-name andaaz-se-api --region us-east-1 \
  --description "Pre-v2 rollback snapshot"

# Step 2: Rebuild & verify the deployment package locally
npm test
npm run package:lambda

# Step 3: Set Lambda configuration (runtime, memory 256MB, timeout 15s, env vars)
JWT_SECRET="$(openssl rand -hex 32)"
aws lambda update-function-configuration \
  --function-name andaaz-se-api \
  --region us-east-1 \
  --handler index.handler \
  --memory-size 256 \
  --timeout 15 \
  --environment "Variables={NODE_ENV=production,STORAGE_BACKEND=dynamodb,DYNAMODB_TABLE=AndaazSeData,DDB_PK_ATTR=pk,DDB_SK_ATTR=sk,S3_BUCKET=andaazse7319,JWT_SECRET=${JWT_SECRET},CORS_ORIGIN=https://<your-frontend-domain>}"

# Step 4: Upload the verified 75 KB deployment zip
aws lambda update-function-code \
  --function-name andaaz-se-api \
  --region us-east-1 \
  --zip-file fileb://dist/andaaz-se-api.zip

# Step 5: Run read-only post-deploy smoke test (zero DB/S3 writes)
API_URL="https://<your-api-id>.execute-api.us-east-1.amazonaws.com" npm run test:aws-smoke

# Step 6 (Optional): Run full write+S3-presign+cleanup smoke test
API_URL="https://<your-api-id>.execute-api.us-east-1.amazonaws.com" node scripts/aws-smoke-test.mjs --full
```

---

## 7. Rollback Procedure

If anything behaves unexpectedly after deploying:

```bash
# Option A (fastest): Restore the exact backup zip taken in Step 1
aws lambda update-function-code \
  --function-name andaaz-se-api \
  --region us-east-1 \
  --zip-file fileb://dist/previous-lambda-backup.zip

# Option B: If using a Lambda alias, point it back to the pre-migration published version
aws lambda update-alias \
  --function-name andaaz-se-api \
  --name live \
  --function-version <PREVIOUS_VERSION_NUMBER> \
  --region us-east-1
```

Because all new DynamoDB items use namespaced `pk` prefixes (`USER#`, `EMAIL#`, `RECIPE#`, `SESSION#`, `MEDIA#`, `RESCUE#`, `TWIN_PATTERN#`, `DADI#TERM`), rolling back code does not corrupt or destroy existing data.

---

## 8. Free-Tier & Promotional Credit Usage Analysis

Every resource used is already provisioned in your account; **zero new AWS services or GSIs are added**.

| AWS Service | Always-Free / Credit-Sensitive Threshold | Projected Dev / MVP Usage | Credit-Burn Risk & Mitigation |
|---|---|---|---|
| **AWS Lambda** (`andaaz-se-api`, 256 MB) | Always-free tier: 1M requests + 400,000 GB-s / month | ~5,000–20,000 req/month (~250–1,000 GB-s) | **Low.** Tiny 75 KB bundle = fast cold starts. Keep API Gateway throttling enabled to prevent loop/bot spikes. |
| **API Gateway HTTP API** (`andaaz-se-http-api`) | HTTP API free tier is 12-month limited (1M req/mo); afterwards ~\$1.00 / 1M requests | <20,000 req/month (<\$0.02/mo even post-free-tier) | **Low**, **will draw tiny credits** once 12-month free tier expires. Set throttling (`20 req/s`). |
| **DynamoDB** (`AndaazSeData`) | Always-free: 25 GB storage + 25 WCU / 25 RCU (provisioned) or on-demand pay-per-request | <50 MB storage; single-partition `GetItem`/`Query` for all user endpoints | **Watch `Scan` usage:** `GET /recipes?scope=public` and `GET /cooking-twin/reference-patterns` use filtered `Scan` (`limit <= 500`). Fine for <2,000 items; add a GSI before scaling public catalog large. |
| **Amazon S3** (`andaazse7319`) | S3 free tier is 12-month limited (5 GB, 20k GET, 2k PUT); afterwards ~\$0.023/GB-mo + PUT/GET per 1k | Moderate if users upload 25 MB videos repeatedly | **Primary credit-burn vector.** Videos are capped at 25 MB and images at 10 MB; `DELETE /media/:id` deletes the S3 object; add an S3 lifecycle rule to prune old test videos. |
| **CloudWatch Logs** (`/aws/lambda/andaaz-se-api`) | Always-free: 5 GB ingestion + 5 GB archive | <50 MB/month (we only log errors, not verbose request bodies) | **Low** if log retention is set to `14` or `30` days. |
| **Data Transfer Out** | 100 GB/month free internet egress | Low for JSON; watch repeated large video downloads | **Moderate for video.** Keep presigned GET TTL at 15 min and compress videos client-side before upload. |
