// Standalone Andaaz Se Video Processing Worker (runs outside Lambda's 15s / 256 MB request path).
// Works with BOTH Local Backend (.local-data + .local-storage) and Live AWS (DynamoDB AndaazSeData + S3 andaazse7319).
//
// Usage:
//   npm run worker:video -- --once
//   npm run worker:video -- --job-id vjob_...
//   STORAGE_BACKEND=dynamodb AWS_PROFILE=andaaz-se-api npm run worker:video -- --once

import { execFileSync } from "node:child_process";
import { loadConfig } from "../src/config.mjs";
import { createStore } from "../src/db/index.mjs";
import { createVideoProcessingModule } from "../src/modules/videoProcessing.mjs";
import { createVideoAnalysisModule } from "../src/modules/videoAnalysis.mjs";
import { VISION_PROMPT_VERSION } from "../src/ai/visionProviders.mjs";
import { detectVideoEngine } from "../src/processing/videoProcessor.mjs";

function parseArgs(argv) {
  const out = { once: false, pollMs: 3000, jobId: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--once") out.once = true;
    else if (argv[i] === "--job-id" && argv[i + 1]) out.jobId = argv[++i];
    else if (argv[i] === "--poll-ms" && argv[i + 1]) out.pollMs = Math.max(500, Number(argv[++i]) || 3000);
  }
  return out;
}

// Hydrate (or refresh) temporary STS/profile credentials via local AWS CLI when running against live DynamoDB/S3.
function loadAwsProfileCredsIfNeeded(env, { forceRefresh = false } = {}) {
  if (env.STORAGE_BACKEND !== "dynamodb") return env;
  if (!forceRefresh && env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) return env;
  const profile = env.AWS_PROFILE || "andaaz-se-api";
  try {
    const raw = execFileSync("aws", ["configure", "export-credentials", "--profile", profile, "--format", "process"], {
      encoding: "utf8",
      timeout: 8000
    });
    const creds = JSON.parse(raw);
    return {
      ...env,
      AWS_ACCESS_KEY_ID: creds.AccessKeyId || "",
      AWS_SECRET_ACCESS_KEY: creds.SecretAccessKey || "",
      AWS_SESSION_TOKEN: creds.SessionToken || ""
    };
  } catch (err) {
    if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) {
      throw new Error(`Unable to load AWS credentials for profile "${profile}" (${err.message}). Run: aws login --profile ${profile}`);
    }
    return env;
  }
}

function createWorkerClients({ forceRefresh = false } = {}) {
  const env = loadAwsProfileCredsIfNeeded(process.env, { forceRefresh });
  const config = loadConfig(env);
  if (config.storage.backend === "dynamodb" && (!config.aws.accessKeyId || !config.aws.secretAccessKey)) {
    throw new Error("STORAGE_BACKEND=dynamodb requires valid AWS credentials; refusing local fallback.");
  }
  const store = createStore(config);
  const videoProcessing = createVideoProcessingModule({ store, config });
  const videoAnalysis = createVideoAnalysisModule({ store, config, videoProcessingModule: videoProcessing });
  return { config, store, videoProcessing, videoAnalysis, refreshedAt: Date.now() };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const engine = detectVideoEngine();
  console.log("[video-worker] Engine detection:", JSON.stringify({
    available: engine.available,
    activeEngine: engine.activeEngine,
    supportedFormats: engine.supportedFormats,
    ffmpegError: engine.ffmpeg?.error || null,
    installHint: engine.installHint || null
  }));
  if (!engine.available) {
    console.error("[video-worker] No video extraction engine available. Exiting.");
    process.exit(1);
  }

  let clients = createWorkerClients();
  const providers = await clients.videoAnalysis.listProviders();

  console.log(`[video-worker] Connected to backend=${clients.config.storage.backend} (table=${clients.config.aws.dynamoTable}, bucket=${clients.config.aws.s3Bucket})`);
  console.log("[video-worker] AI vision provider:", JSON.stringify({ ...providers.activeVisionProvider, promptVersion: VISION_PROMPT_VERSION }));

  if (args.jobId) {
    const res = args.jobId.startsWith("aijob_")
      ? await clients.videoAnalysis.processAnalysisJob(args.jobId)
      : await clients.videoProcessing.processJob(args.jobId);
    console.log("[video-worker] Processed job:", JSON.stringify(res));
    return;
  }

  const runPass = async () => {
    // Proactively refresh short-lived `aws login` STS tokens every 11 minutes so live demos never stall.
    if (clients.config.storage.backend === "dynamodb" && Date.now() - clients.refreshedAt > 11 * 60 * 1000) {
      clients = createWorkerClients({ forceRefresh: true });
      console.log("[video-worker] Refreshed temporary AWS STS credentials.");
    }
    const processedFrames = await clients.videoProcessing.processQueuedJobs({ limit: 10 });
    for (const r of processedFrames) {
      console.log("[video-worker] Finished frame job:", JSON.stringify({
        jobId: r.jobId,
        mediaId: r.mediaId,
        status: r.status,
        engine: r.engine,
        extractedFrameCount: r.extractedFrameCount,
        duplicateFramesSkipped: r.duplicateFramesSkipped,
        errorCode: r.errorCode || null
      }));
    }
    const processedAi = await clients.videoAnalysis.processQueuedAnalysisJobs({ limit: 5 });
    for (const a of processedAi) {
      console.log("[video-worker] Finished AI vision job:", JSON.stringify({
        jobId: a.jobId,
        mediaId: a.mediaId,
        status: a.status,
        provider: a.provider,
        modelId: a.modelId,
        framesAnalyzed: a.framesAnalyzed,
        observationsCount: a.observationsCount,
        avgLatencyMs: a.avgLatencyMs,
        errorCode: a.errorCode || null
      }));
    }
    return processedFrames.length + processedAi.length;
  };

  if (args.once) {
    const count = await runPass();
    console.log(`[video-worker] --once complete (${count} job(s) processed).`);
    return;
  }

  console.log(`[video-worker] Polling for queued video jobs every ${args.pollMs}ms (Ctrl+C to stop)...`);
  let stopping = false;
  process.on("SIGINT", () => { stopping = true; });
  process.on("SIGTERM", () => { stopping = true; });

  while (!stopping) {
    try {
      await runPass();
    } catch (err) {
      if (clients.config.storage.backend === "dynamodb" && /expired|security token/i.test(String(err.message || ""))) {
        try {
          clients = createWorkerClients({ forceRefresh: true });
          console.log("[video-worker] Recovered from expired STS token by refreshing AWS profile credentials.");
          continue;
        } catch (refreshErr) {
          console.error("[video-worker] Credential refresh failed:", refreshErr.message);
        }
      }
      console.error("[video-worker] Poll error:", err.message);
    }
    await new Promise((r) => setTimeout(r, args.pollMs));
  }
}

main().catch((err) => {
  console.error("[video-worker] Fatal:", err.message);
  process.exit(1);
});
