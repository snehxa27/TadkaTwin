# Andaaz Se — AWS Connection Diagnosis & Simple Architecture Guide

> **Read-Only Guarantee:** All AWS checks below were strictly read-only (`aws apigatewayv2 get-*`, `aws lambda get-function-configuration`, `aws logs`, and HTTP `GET`/`OPTIONS`). Zero AWS resources, Lambda code, IAM roles, or billing settings were modified.

---

## 1. Live AWS Inspection Results (`us-east-1`, profile `andaaz-se-api`)

| Component | Verified Value / Response | Status |
|---|---|---|
| **API Gateway (`andaaz-se-http-api`)** | ID `9e4nm2z6p8` · Stage `$default` (`AutoDeploy: true`) · URL: `https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com` | Active |
| **API Gateway CORS (`CorsConfiguration`)** | **Not configured** (`undefined`) | **Blocker** |
| **API Gateway Routes** | Only 4 routes exist: `GET /health`, `GET /recipes`, `POST /recipes`, `ANY /andaaz-se-api` (no `$default` or `ANY /{proxy+}` catch-all) | **Blocker** |
| **Lambda Integration** | `AWS_PROXY` v2.0 → `arn:aws:lambda:us-east-1:<AWS_ACCOUNT_ID>:function:andaaz-se-api` | Wired |
| **Lambda (`andaaz-se-api`)** | Runtime `nodejs26.x`, Handler `index.handler`, **`CodeSize: 1098` bytes**, `MemorySize: 128 MB`, `Timeout: 3s`, `Environment: null` | **Blocker (Starter stub only)** |
| **`GET /health`** (with `Origin: http://127.0.0.1:5173`) | `HTTP/2 200` → `{"success":true,"message":"Andaaz Se API is running!","project":"Andaaz Se","version":"1.0.0"}` (`access-control-allow-origin: *`, `access-control-allow-headers: Content-Type`, `access-control-allow-methods: GET,POST,OPTIONS`) | Returns starter stub (not full backend) |
| **`GET /recipes`** | `HTTP/2 200` → **Same exact static starter JSON** (no DynamoDB read) | Returns starter stub |
| **`OPTIONS /health`** (browser CORS preflight) | **`HTTP/2 404`** → `{"message":"Not Found"}` (no `Access-Control-*` headers) | **Blocker (Browser CORS fails)** |
| **CloudWatch Logs (`/aws/lambda/andaaz-se-api`)** | Clean executions (`35.53 ms` + `273.58 ms`, `103 MB / 128 MB`, zero crashes) | Healthy |

---

## 2. Why the Frontend Couldn't Connect (In Plain English)

Think of your app like a restaurant order: the **Frontend** (your browser) sends orders to **API Gateway** (the front door), which hands them to **Lambda** (the kitchen). Right now, four concrete things stop the browser from using AWS:

1. **Missing URL in local frontend (Fixed locally):** Before this fix, the frontend shipped with a blank `AWS_API_BASE_URL` (and a placeholder `YOUR_API_ID` in `.env.example`), and clicking **Test Live /health** read the old saved URL instead of what you just typed. Both are now fixed locally.
2. **Browser CORS Preflight gets a `404 Not Found`:** Whenever a browser sends JSON or a login token (`Authorization: Bearer ...`), it first knocks with an invisible `OPTIONS` check ("preflight"). Because `andaaz-se-http-api` has **no CORS configuration** and **no `OPTIONS` route**, API Gateway immediately replies `404 Not Found` before Lambda even wakes up — and the browser blocks the request with a network/CORS error.
3. **Only 4 routes exist on API Gateway:** Routes like `/auth/register`, `/auth/login`, `/sessions`, `/media/prepare-video`, `/cooking-twin/*`, `/dadi-dictionary`, and `/rescue/*` do not exist on `9e4nm2z6p8` yet, so API Gateway returns `404 Not Found` for all of them.
4. **Live Lambda is still the 1 KB starter stub:** `andaaz-se-api` is `1,098 bytes` with zero environment variables (`JWT_SECRET`, `DYNAMODB_TABLE`, `S3_BUCKET`, `STORAGE_BACKEND`). Even `GET /health` and `GET /recipes` return the same static `"Andaaz Se API is running!"` text instead of reading DynamoDB or S3.

**Honest Current Status:**
- **Local Mode (`npm run dev:all`):** **100% working** — full 67-route backend on `http://127.0.0.1:3000` + frontend on `http://127.0.0.1:5173`.
- **AWS Mode (`https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com`):** **Not connected for full app use yet.** Only `GET /health` and `GET /recipes` respond, and both return the 1 KB starter stub. Full AWS connectivity requires your approval to deploy `dist/andaaz-se-api.zip`, add a `$default` route + CORS on API Gateway, set Lambda env vars, and configure S3 CORS on `andaazse7319`.

---

## 3. Simple Architecture: How Everything Connects

```mermaid
flowchart LR
    User["Browser\n(Andaaz Se Frontend)"]
    APIGW["AWS API Gateway\n(andaaz-se-http-api\n9e4nm2z6p8)"]
    Lambda["AWS Lambda\n(andaaz-se-api\nNode.js 26)"]
    DDB[("DynamoDB\nAndaazSeData\npk / sk")]
    S3[("Amazon S3\nandaazse7319\nPhotos & Videos")]

    User -- "1. HTTPS JSON requests\n(+ JWT Bearer token)" --> APIGW
    APIGW -- "2. Forwards request\n(HTTP API v2.0)" --> Lambda
    Lambda -- "3. Reads & saves\nusers, recipes, sessions,\nDNA, Twin patterns" --> DDB
    Lambda -- "4. Signs short-lived\nS3 upload/download URL" --> User
    User -- "5. Direct binary PUT/GET\n(videos & photos)" --> S3
```

### Step-by-Step (What Each Piece Does)

1. **Frontend (`frontend/`):** Runs in your browser (HTML, CSS, JS). It holds zero AWS keys or database passwords. It talks to ONE backend base URL (either Local `http://127.0.0.1:3000` or AWS `https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com`).
2. **API Gateway (`andaaz-se-http-api`):** Your public HTTPS front door. It receives browser requests, handles browser CORS checks (`OPTIONS`), and routes matching paths to Lambda.
3. **Lambda (`andaaz-se-api`):** Your Node.js backend code (`dist/andaaz-se-api.zip`, 75 KB). It verifies JWT tokens, validates inputs, runs Cooking DNA / Personal Cooking Twin / Gesture / Rescue logic, talks to DynamoDB, and creates temporary signed S3 URLs.
4. **DynamoDB (`AndaazSeData`):** Stores all structured app data (users, recipes, cooking sessions, stages, frames, Cooking DNA, Personal Cooking Twin patterns) using partition key `pk` and sort key `sk`.
5. **Amazon S3 (`andaazse7319`):** Stores large files (cooking photos and videos). Instead of pushing a 25 MB video through API Gateway/Lambda, Lambda gives the browser a 15-minute signed URL so the browser uploads directly to S3.

---

## 4. What Needs Your Approval Before AWS Works End-to-End

When you are ready to connect live AWS (none of these have been run):
1. Deploy [dist/andaaz-se-api.zip](file:///Users/sneha/Desktop/andaaz-se-api/dist/andaaz-se-api.zip) to Lambda `andaaz-se-api`, raise memory/timeout to `256 MB / 15s`, and set env vars (`NODE_ENV=production`, `STORAGE_BACKEND=dynamodb`, `DYNAMODB_TABLE=AndaazSeData`, `S3_BUCKET=andaazse7319`, `JWT_SECRET`, `CORS_ORIGIN`).
2. On API Gateway `9e4nm2z6p8`, add a `$default` catch-all route pointing to integration `13y3s9u` and enable HTTP API CORS (`AllowOrigins`, `AllowMethods: GET,POST,PUT,PATCH,DELETE,OPTIONS`, `AllowHeaders: Content-Type,Authorization`).
3. Verify the Lambda execution role has least-privilege access to `AndaazSeData` and `andaazse7319/users/*`, and add a `PUT` CORS rule on S3 bucket `andaazse7319` (exact commands are in [AWS_DEPLOYMENT.md](file:///Users/sneha/Desktop/andaaz-se-api/AWS_DEPLOYMENT.md)).
