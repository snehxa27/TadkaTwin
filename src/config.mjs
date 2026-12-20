import path from "node:path";

const DEV_FALLBACK_SECRET = "andaaz-se-local-dev-only-secret-change-in-prod-32b";

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || (env.AWS_LAMBDA_FUNCTION_NAME ? "production" : "development");
  const isLambda = Boolean(env.AWS_LAMBDA_FUNCTION_NAME);
  const storageBackend = env.STORAGE_BACKEND || (isLambda ? "dynamodb" : "local");
  const jwtSecret = env.JWT_SECRET || (nodeEnv === "production" ? "" : DEV_FALLBACK_SECRET);

  return {
    project: "Andaaz Se",
    version: "1.0.0",
    nodeEnv,
    isLambda,
    port: parsePositiveInt(env.PORT, 3000),
    aws: {
      region: env.AWS_REGION || "us-east-1",
      dynamoTable: env.DYNAMODB_TABLE || "AndaazSeData",
      pkAttr: env.DDB_PK_ATTR || "pk",
      skAttr: env.DDB_SK_ATTR || "sk",
      s3Bucket: env.S3_BUCKET || "andaazse7319",
      lambdaFunction: env.AWS_LAMBDA_FUNCTION_NAME || "andaaz-se-api",
      apiGateway: "andaaz-se-http-api",
      logGroup: "/aws/lambda/andaaz-se-api",
      accessKeyId: env.AWS_ACCESS_KEY_ID || "",
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY || "",
      sessionToken: env.AWS_SESSION_TOKEN || ""
    },
    storage: {
      backend: storageBackend,
      localDataFile: env.LOCAL_DATA_FILE === "memory"
        ? null
        : path.resolve(env.LOCAL_DATA_FILE || (isLambda ? "/tmp/andaazse.json" : ".local-data/andaazse.json")),
      localStorageDir: path.resolve(env.LOCAL_STORAGE_DIR || (isLambda ? "/tmp/andaazse-storage" : ".local-storage")),
      presignTtlSeconds: parsePositiveInt(env.MEDIA_PRESIGN_TTL_SECONDS, 900)
    },
    auth: {
      jwtSecret,
      accessTtlSeconds: parsePositiveInt(env.JWT_ACCESS_TTL_SECONDS, 3600),
      refreshTtlSeconds: parsePositiveInt(env.JWT_REFRESH_TTL_SECONDS, 604800)
    },
    security: {
      corsOrigin: env.CORS_ORIGIN || "*",
      rateLimitWindowMs: parsePositiveInt(env.RATE_LIMIT_WINDOW_MS, 60000),
      rateLimitMax: parsePositiveInt(env.RATE_LIMIT_MAX_REQUESTS, 120),
      maxJsonBodyBytes: parsePositiveInt(env.MAX_JSON_BODY_BYTES, 1024 * 1024),
      maxUploadBytes: parsePositiveInt(env.MAX_UPLOAD_BYTES, 25 * 1024 * 1024)
    }
  };
}
