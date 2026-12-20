import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, "dist");
const ZIP_PATH = path.join(DIST_DIR, "andaaz-se-api.zip");

function collectMjsFiles(dir, relPrefix = "") {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...collectMjsFiles(full, rel));
    } else if (entry.name.endsWith(".mjs") && rel !== "src/server.mjs") {
      out.push(rel);
    }
  }
  return out;
}

function buildPackage() {
  fs.mkdirSync(DIST_DIR, { recursive: true });
  if (fs.existsSync(ZIP_PATH)) fs.unlinkSync(ZIP_PATH);

  const files = [
    "index.mjs",
    "package.json",
    ...collectMjsFiles(path.join(ROOT, "src"), "src").sort()
  ];

  // Verify no accidental secret files or local artifacts are staged
  for (const f of files) {
    if (f.includes(".env") || f.includes(".local-") || f.includes("test/")) {
      throw new Error(`Refusing to package non-runtime file: ${f}`);
    }
  }

  execFileSync("zip", ["-q", "-X", ZIP_PATH, ...files], { cwd: ROOT });

  const zipBuf = fs.readFileSync(ZIP_PATH);
  const sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");
  const uncompressedBytes = files.reduce((sum, f) => sum + fs.statSync(path.join(ROOT, f)).size, 0);

  // Cold-start verify the extracted zip in an isolated temp directory simulating AWS Lambda
  const verifyDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-zip-verify-"));
  try {
    execFileSync("unzip", ["-q", ZIP_PATH, "-d", verifyDir]);
    const checkScript = `
      import { handler } from "${path.join(verifyDir, "index.mjs")}";
      const root = await handler(
        { version: "2.0", rawPath: "/", requestContext: { http: { method: "GET", path: "/", sourceIp: "203.0.113.1" } } },
        { awsRequestId: "lambda-verify-req-1" }
      );
      const health = await handler(
        { version: "2.0", rawPath: "/health", requestContext: { http: { method: "GET", path: "/health", sourceIp: "203.0.113.1" } } },
        { awsRequestId: "lambda-verify-req-2" }
      );
      const rBody = JSON.parse(root.body);
      const hBody = JSON.parse(health.body);
      if (root.statusCode !== 200 || rBody.message !== "Andaaz Se API is running!") process.exit(2);
      if (health.statusCode !== 200 || hBody.data.storageBackend !== "dynamodb") process.exit(3);
      if (hBody.data.infrastructure.keySchema.partitionKey !== "pk" || hBody.data.infrastructure.keySchema.sortKey !== "sk") process.exit(4);
      if (health.headers["X-Request-Id"] !== "lambda-verify-req-2") process.exit(5);
      console.log(JSON.stringify({ verified: true, rootStatus: root.statusCode, healthBackend: hBody.data.storageBackend, keySchema: hBody.data.infrastructure.keySchema }));
    `;
    const verifyOut = execFileSync(process.execPath, ["--input-type=module", "-e", checkScript], {
      cwd: verifyDir,
      env: {
        PATH: process.env.PATH,
        AWS_LAMBDA_FUNCTION_NAME: "andaaz-se-api",
        AWS_REGION: "us-east-1",
        DYNAMODB_TABLE: "AndaazSeData",
        S3_BUCKET: "andaazse7319",
        JWT_SECRET: "zip-verification-secret-at-least-32-characters!!"
      },
      encoding: "utf8"
    });

    console.log(JSON.stringify({
      artifact: path.relative(ROOT, ZIP_PATH),
      fileCount: files.length,
      compressedBytes: zipBuf.length,
      compressedKB: Number((zipBuf.length / 1024).toFixed(2)),
      uncompressedKB: Number((uncompressedBytes / 1024).toFixed(2)),
      sha256,
      coldStartVerification: JSON.parse(verifyOut.trim())
    }, null, 2));
  } finally {
    fs.rmSync(verifyDir, { recursive: true, force: true });
  }
}

buildPackage();
