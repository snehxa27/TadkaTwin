# Andaaz Se — AWS Deployment Report & Beginner-Friendly Guide (Mission 13)

**Deployment Date:** 2026-12-19  
**Region:** `us-east-1` (AWS Profile: `andaaz-se-api`)  
**Live API Base URL:** `https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com`  
**Status:** **LIVE & VERIFIED END-TO-END** (API Gateway + Lambda + DynamoDB + S3 + Frontend Browser)

---

## 1. Plain-English Guide: What Every AWS Component Does

```mermaid
flowchart LR
    Browser["Your Browser\n(http://127.0.0.1:5173)"]
    APIGW["AWS API Gateway\nandaaz-se-http-api\n(ID: 9e4nm2z6p8)"]
    Lambda["AWS Lambda\nandaaz-se-api\n(Node.js 26, 256 MB)"]
    DDB[("DynamoDB\nAndaazSeData\n(pk / sk)")]
    S3[("Amazon S3\nandaazse7319\n(Private Bucket)")]
    CW["CloudWatch Logs\n/aws/lambda/andaaz-se-api"]

    Browser -- "1. HTTPS JSON + JWT token" --> APIGW
    APIGW -- "2. Checks CORS & routes request" --> Lambda
    Lambda -- "3. Saves & reads app data" --> DDB
    Lambda -- "4. Signs 15-min upload/download URL" --> Browser
    Browser -- "5. Direct binary PUT/GET (videos/photos)" --> S3
    Lambda -. "Writes error/run logs" .-> CW
```

1. **AWS API Gateway (`andaaz-se-http-api`, ID `9e4nm2z6p8`):**  
   The public HTTPS front door for your backend (`https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com`). It handles browser security checks (`CORS` / `OPTIONS` preflight) and forwards all 67 Andaaz Se API routes via the `$default` catch-all route to Lambda.
2. **AWS Lambda (`andaaz-se-api`, Version `1`, `75.17 KB` ZIP):**  
   Runs your Node.js backend code only when a request arrives (zero idle server bills). It handles login/registration (scrypt + JWT), Recipe CRUD, Cooking Sessions, Stage Tracker, Evidence Timeline, Dadi Dictionary, Gesture-to-Quantity, Cooking DNA, Personal Cooking Twin, Recipe Rescue, and signed S3 URL generation.
3. **Amazon DynamoDB (`AndaazSeData`, `pk` / `sk`):**  
   Your serverless NoSQL database. Stores users, recipes, cooking sessions, stages, frames, observations, media metadata, Cooking DNA, Personal Cooking Twin patterns, custom Dadi Dictionary terms, and rescue history. **Existing table and data were preserved untouched — zero new tables or GSIs were created.**
4. **Amazon S3 (`andaazse7319`, private bucket):**  
   Stores cooking photos and videos under `users/<userId>/...`. Instead of routing large 25 MB videos through Lambda, Lambda signs a temporary 15-minute URL so the browser uploads and downloads directly to/from S3 securely. Block Public Access remains ON.
5. **AWS IAM Role (`andaaz-se-api-role-7u18izd9`):**  
   The digital keycard Lambda uses to talk to CloudWatch, DynamoDB, and S3 without storing permanent AWS keys in your code. We preserved your existing `AndaazSeDynamoDBAccess` policy and added a minimal least-privilege inline policy `AndaazSeAppAccess` (`dynamodb:Scan` on `AndaazSeData` + `s3:PutObject/GetObject/DeleteObject` scoped strictly to `andaazse7319/users/*`).
6. **Amazon CloudWatch (`/aws/lambda/andaaz-se-api`):**  
   Records Lambda invocation metrics, latency, memory usage, and structured error logs for debugging.

---

## 2. Exact Changes Applied (Zero New Paid Services Created)

| Resource | Exact Change Applied | Cost Impact |
|---|---|---|
| **Lambda `andaaz-se-api`** | Uploaded [dist/andaaz-se-api.zip](file:///Users/sneha/Desktop/andaaz-se-api/dist/andaaz-se-api.zip) (`76,976 bytes`, includes all 7 Mission 12 fixes), published `Version 1`, set `MemorySize: 256 MB`, `Timeout: 15s`, and production env vars (`NODE_ENV=production`, `STORAGE_BACKEND=dynamodb`, `DYNAMODB_TABLE=AndaazSeData`, `DDB_PK_ATTR=pk`, `DDB_SK_ATTR=sk`, `S3_BUCKET=andaazse7319`, random 64-hex `JWT_SECRET`, `CORS_ORIGIN=http://127.0.0.1:5173,http://localhost:5173`) | Existing resource; fits within Free Plan / pay-per-request Lambda allowance |
| **API Gateway `9e4nm2z6p8`** | Added `$default` catch-all route (`RouteId: rilabvt` → `integrations/13y3s9u`), enabled HTTP API CORS (`AllowOrigins: http://127.0.0.1:5173, http://localhost:5173`), added Lambda invoke permission `apigw-andaaz-se-default-route` | Existing HTTP API; zero new APIs created |
| **IAM Role `andaaz-se-api-role-7u18izd9`** | Added minimal inline policy `AndaazSeAppAccess` (`dynamodb:Scan` on `AndaazSeData`; `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on `andaazse7319/users/*`) | Free |
| **S3 Bucket `andaazse7319`** | Added browser upload/download CORS rule (`PUT`, `GET`, `HEAD` from `http://127.0.0.1:5173` & `http://localhost:5173`; `ExposeHeaders: ETag`) | Free (existing bucket; test video deleted after verification) |
| **Frontend Default Config** | Updated [frontend/server.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/server.mjs), [frontend/src/config.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/config.mjs), and [frontend/.env.example](file:///Users/sneha/Desktop/andaaz-se-api/frontend/.env.example) to default to `mode: "aws"` (`https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com`); Local Backend & Demo Mode switcher preserved in Settings | Free |

---

## 3. Live AWS Verification Results (Real Requests — Zero Mocks)

| # | Live Check | Result | Verified Evidence |
|---|---|---|---|
| 1 | `OPTIONS /health` (CORS Preflight from `http://127.0.0.1:5173`) | **PASS** | `HTTP 204`, `Access-Control-Allow-Origin: http://127.0.0.1:5173` |
| 2 | `GET /` (Original root contract) | **PASS** | `HTTP 200` — `"Andaaz Se API is running!"` |
| 3 | `GET /health` | **PASS** | `status: "ok"`, `storageBackend: "dynamodb"`, `AndaazSeData (pk/sk)`, `s3Bucket: "andaazse7319"` |
| 4 | `POST /auth/register` + `POST /auth/login` + `GET /auth/me` | **PASS** | User created in DynamoDB `AndaazSeData`, JWT issued and verified |
| 5 | Recipe Persistence (`POST /recipes` → `GET` → `DELETE`) | **PASS** | Recipe persisted in `AndaazSeData`, retrieved cleanly, and test item cleaned up |
| 6 | S3 Video Prepare (`POST /media/prepare-video`) | **PASS** | Returned `storageProvider: "s3"` pointing to `andaazse7319.s3.us-east-1.amazonaws.com` |
| 7 | S3 CORS Preflight (`OPTIONS` on presigned S3 URL) | **PASS** | `HTTP 200`, `Access-Control-Allow-Origin: http://127.0.0.1:5173` |
| 8 | **Direct S3 Video Upload (Real 7.95 MB `.mp4` clip)** | **PASS** | `8,336,205` bytes uploaded directly to S3 `andaazse7319` (`etag: "d47f6dcf274283c4440f72355c9c0f08"`, `100%` progress) |
| 9 | Confirm + Signed S3 Download + Byte-for-Byte Match | **PASS** | `status: "uploaded"`, downloaded `8,336,205` bytes from S3 signed URL, **SHA-256 exact match: `true`** |
| 10 | S3 + DynamoDB Cleanup (`DELETE /media/:id`) | **PASS** | Test S3 object and DynamoDB metadata removed cleanly |
| 11 | **Real Chrome Frontend → Live AWS `/health`** | **PASS** | Opened `http://127.0.0.1:5173/#/settings` with zero manual edits: defaulted to `aws`, clicked `Test Live /health`, displayed green `Connected! Backend: dynamodb · Table: AndaazSeData (pk/sk) · S3: andaazse7319` with `0` console errors ([09-aws-connected-settings.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/09-aws-connected-settings.png)) |
| 12 | Full Automated Suite (`npm test`) | **PASS** | **46 / 46 tests passed** (zero regressions) |

---

## 4. How to Run the Frontend Against Live AWS Now

You no longer even need to run the local backend server (`:3000`) to use Andaaz Se! Just start the frontend:

```bash
npm run frontend:start
```

Then open **`http://127.0.0.1:5173`** (note: if your browser previously saved `"local"` in `localStorage`, visit **Profile Menu → Profile & Settings (`#/settings`)**, choose **AWS API Gateway (`andaaz-se-http-api`)**, and click **Save Backend Configuration** — or clear `localStorage` once).

---

## 5. Rollback Plan (Restore Original State in Under 60 Seconds)

A backup of the original `1,098`-byte starter Lambda ZIP was saved before deployment at:
`/Users/sneha/.gemini/antigravity/brain/26001d24-cc59-47c1-9ff2-1d976db76802/scratch/aws-rollback-backup/andaaz-se-api-original.zip`

If you ever want to roll back AWS to the exact pre-Mission-13 state (preserving DynamoDB data):

```bash
# 1. Restore original Lambda ZIP, memory (128 MB), timeout (3s), and clear env vars
aws lambda update-function-code \
  --function-name andaaz-se-api \
  --zip-file fileb:///Users/sneha/.gemini/antigravity/brain/26001d24-cc59-47c1-9ff2-1d976db76802/scratch/aws-rollback-backup/andaaz-se-api-original.zip \
  --profile andaaz-se-api --region us-east-1

aws lambda wait function-updated-v2 --function-name andaaz-se-api --profile andaaz-se-api --region us-east-1

aws lambda update-function-configuration \
  --function-name andaaz-se-api --memory-size 128 --timeout 3 \
  --environment '{"Variables":{}}' \
  --profile andaaz-se-api --region us-east-1

# 2. Remove the $default catch-all route and API Gateway CORS
aws apigatewayv2 delete-route --api-id 9e4nm2z6p8 --route-id rilabvt --profile andaaz-se-api --region us-east-1
aws apigatewayv2 delete-cors-configuration --api-id 9e4nm2z6p8 --profile andaaz-se-api --region us-east-1
aws lambda remove-permission --function-name andaaz-se-api --statement-id apigw-andaaz-se-default-route --profile andaaz-se-api --region us-east-1

# 3. Remove the added inline IAM policy and S3 CORS rule
aws iam delete-role-policy --role-name andaaz-se-api-role-7u18izd9 --policy-name AndaazSeAppAccess --profile andaaz-se-api
aws s3api delete-bucket-cors --bucket andaazse7319 --profile andaaz-se-api --region us-east-1
```

And in the frontend, simply switch Settings (`#/settings`) back to **Local Backend (`npm start`)**.
