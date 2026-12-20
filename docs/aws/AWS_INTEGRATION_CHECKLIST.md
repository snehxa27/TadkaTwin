# Andaaz Se — AWS Integration & Controlled Deployment Checklist

> **Boundary Note:** No live AWS resources were modified, deployed, or queried during autonomous development. Complete each step below manually after reviewing the code and `TEST_REPORT.md`.

---

## 1. Existing AWS Infrastructure Verified in Code

| Resource | Configured Value | Code Location |
|---|---|---|
| Region | `us-east-1` | `src/config.mjs` (`AWS_REGION`) |
| DynamoDB Table | `AndaazSeData` | `src/config.mjs` (`DYNAMODB_TABLE`) |
| DynamoDB Keys | Partition: `pk` (String), Sort: `sk` (String) | `src/config.mjs` (`DDB_PK_ATTR=pk`, `DDB_SK_ATTR=sk`) |
| S3 Bucket | `andaazse7319` | `src/config.mjs` (`S3_BUCKET`) |
| Lambda Function | `andaaz-se-api` (handler: `index.handler`) | `index.mjs` |
| API Gateway | `andaaz-se-http-api` (HTTP API payload v2.0) | `src/lib/http.mjs`, `src/app.mjs` |
| CloudWatch Logs | `/aws/lambda/andaaz-se-api` | Structured JSON `console.error` in `src/app.mjs` |

---

## 2. Pre-Deployment Verification Steps (Read-Only Checks)

- [ ] **Confirm DynamoDB key schema** matches `pk` (String) and `sk` (String):
  ```bash
  aws dynamodb describe-table --table-name AndaazSeData --region us-east-1 --query 'Table.KeySchema'
  ```
- [ ] **Confirm Lambda runtime** is Node.js 20.x or 22.x (ESM `.mjs` + native `fetch` supported):
  ```bash
  aws lambda get-function-configuration --function-name andaaz-se-api --region us-east-1 --query '{Runtime:Runtime,Handler:Handler,Timeout:Timeout,MemorySize:MemorySize}'
  ```
- [ ] **Confirm Lambda Handler** is `index.handler` and Timeout is at least `10` seconds (recommended: `15s`, Memory `256 MB` for fast `scrypt` hashing within Free Plan allowances).

---

## 3. Lambda Environment Variables (Set in AWS Console or CLI)

Do **not** commit secrets to git. Generate a strong random `JWT_SECRET` (e.g., `openssl rand -hex 32`) and set these on `andaaz-se-api`:

| Variable | Recommended Production Value |
|---|---|
| `NODE_ENV` | `production` |
| `STORAGE_BACKEND` | `dynamodb` |
| `AWS_REGION` | `us-east-1` |
| `DYNAMODB_TABLE` | `AndaazSeData` |
| `DDB_PK_ATTR` | `pk` |
| `DDB_SK_ATTR` | `sk` |
| `S3_BUCKET` | `andaazse7319` |
| `JWT_SECRET` | `<64-char random hex secret>` |
| `CORS_ORIGIN` | `https://<your-frontend-domain>` |
| `MEDIA_PRESIGN_TTL_SECONDS` | `900` |
| `RATE_LIMIT_MAX_REQUESTS` | `120` |

*(Do NOT set `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` manually in Lambda env vars—Lambda injects them automatically from its IAM execution role, and `dynamoStore.mjs` / `media.mjs` read them dynamically.)*

---

## 4. Least-Privilege IAM Execution Role Checklist (`andaaz-se-api`)

Verify the Lambda execution role grants **only** these permissions (no wildcard `*` resources):

- **CloudWatch Logs:** `logs:CreateLogStream`, `logs:PutLogEvents` on `arn:aws:logs:us-east-1:<ACCOUNT_ID>:log-group:/aws/lambda/andaaz-se-api:*`
- **DynamoDB (`AndaazSeData`):** `dynamodb:GetItem`, `dynamodb:PutItem`, `dynamodb:DeleteItem`, `dynamodb:Query`, `dynamodb:Scan` on `arn:aws:dynamodb:us-east-1:<ACCOUNT_ID>:table/AndaazSeData`
- **S3 (`andaazse7319`):** `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on `arn:aws:s3:::andaazse7319/users/*`

---

## 5. S3 Bucket (`andaazse7319`) & API Gateway (`andaaz-se-http-api`) Checklist

- [ ] **S3 Public Access Block:** Keep all 4 Block Public Access settings **ON** (media is accessed exclusively via short-lived SigV4 presigned URLs).
- [ ] **S3 CORS Policy:** Allow `PUT` and `GET` from your frontend origin with `AllowedHeaders: ["Content-Type"]` and `ExposeHeaders: ["ETag"]`.
- [ ] **API Gateway Routes:** Ensure `andaaz-se-http-api` routes `GET /` and `$default` (or `ANY /{proxy+}`) to `andaaz-se-api` using **Payload Format Version 2.0**.
- [ ] **API Gateway Throttling (Free):** Set stage throttling (e.g., `ThrottlingRateLimit: 20`, `ThrottlingBurstLimit: 40`) to prevent accidental runaway invocation bills.
- [ ] **CloudWatch Log Retention:** Set retention on `/aws/lambda/andaaz-se-api` (e.g., 14 or 30 days) to avoid unbounded log storage charges.

---

## 6. Packaging & Controlled Deployment Commands

Because the backend has **zero external npm dependencies**, packaging is instant and produces a ~50 KB zip:

```bash
# 1. Run full local verification first
npm test

# 2. Build clean deployment archive (excludes tests, local dev data, .env)
zip -r andaaz-se-api.zip index.mjs package.json src/

# 3. Deploy code to existing Lambda function (only when ready)
aws lambda update-function-code \
  --function-name andaaz-se-api \
  --zip-file fileb://andaaz-se-api.zip \
  --region us-east-1
```

---

## 7. Post-Deploy Smoke Tests

After deploying, verify against your API Gateway invoke URL (`API_URL`):

```bash
# 1. Preserved original root endpoint
curl -s "$API_URL/"

# 2. Health check confirming dynamodb backend & pk/sk schema
curl -s "$API_URL/health"

# 3. Public endpoints (zero DB writes)
curl -s "$API_URL/dadi-dictionary/lookup?q=bhunna"
curl -s "$API_URL/intelligence/gestures"
curl -s "$API_URL/rescue/problems"
```

## 8. Free-Tier / Cost Guardrails

- **No extra AWS services added:** Uses only your existing Lambda, API Gateway HTTP API, DynamoDB table (no GSIs), S3 bucket, and CloudWatch log group.
- **Keep `AndaazSeData` within free allowances:** Avoid unnecessary large scans; user-scoped queries (`recipes?scope=mine`, `sessions`, `stages`, `frames`, `media`, `cooking-dna`, `rescue/history`) all use single-partition `GetItem`/`Query` on `pk` + `sk`.
- **Budget Alarm:** Confirm an AWS Billing Budget alert is active on your account before opening public traffic.
