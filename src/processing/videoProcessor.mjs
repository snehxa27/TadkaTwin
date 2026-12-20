import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(THIS_DIR, "..", "..");
const AVF_SOURCE_PATH = path.join(PROJECT_ROOT, "scripts", "avfoundation-extractor.m");
const AVF_BINARY_PATH = path.join(os.tmpdir(), "andaaz-avf-extractor-v1");

const SUPPORTED_EXTENSIONS = new Set([".mp4", ".mov", ".webm"]);
const SUPPORTED_MIMES = new Set(["video/mp4", "video/quicktime", "video/webm"]);
const DEFAULT_MAX_VIDEO_BYTES = 25 * 1024 * 1024;

export function computeLongestEdgeDimensions(width, height, maxEdge) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const longest = Math.max(w, h);
  if (!maxEdge || longest <= maxEdge) return { width: Math.round(w), height: Math.round(h) };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale))
  };
}

export function buildLongestEdgeFfmpegFilter(maxEdge) {
  return `scale='if(gte(iw,ih),min(${maxEdge},iw),-2)':'if(gte(iw,ih),-2,min(${maxEdge},ih))'`;
}

export function formatVideoTimestamp(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

export function hammingDistance64(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== 16 || hexB.length !== 16) return 64;
  let xor = BigInt(`0x${hexA}`) ^ BigInt(`0x${hexB}`);
  let count = 0;
  while (xor > 0n) {
    count += Number(xor & 1n);
    xor >>= 1n;
  }
  return count;
}

export function computeAHash64FromGray64(bytes) {
  if (!bytes || bytes.length < 64) return "0000000000000000";
  let sum = 0;
  for (let i = 0; i < 64; i++) sum += bytes[i];
  const avg = sum / 64;
  let hash = 0n;
  for (let i = 0; i < 64; i++) {
    if (bytes[i] >= avg) hash |= 1n << BigInt(i);
  }
  return hash.toString(16).padStart(16, "0");
}

function checkFfmpeg() {
  const ff = spawnSync("ffmpeg", ["-version"], { encoding: "utf8", timeout: 4000 });
  const fp = spawnSync("ffprobe", ["-version"], { encoding: "utf8", timeout: 4000 });
  if (ff.status === 0 && fp.status === 0) {
    const versionLine = (ff.stdout || "").split("\n")[0]?.trim() || "ffmpeg";
    return { available: true, version: versionLine, error: null };
  }
  const errText = (ff.stderr || fp.stderr || ff.error?.message || "ffmpeg not installed").trim().split("\n")[0];
  return { available: false, version: null, error: errText };
}

function ensureAvFoundationBinary() {
  if (process.platform !== "darwin" || !fs.existsSync(AVF_SOURCE_PATH)) {
    return { available: false, binaryPath: null, error: "macOS AVFoundation helper unavailable on this platform" };
  }
  try {
    const srcMtime = fs.statSync(AVF_SOURCE_PATH).mtimeMs;
    const binExists = fs.existsSync(AVF_BINARY_PATH);
    if (!binExists || fs.statSync(AVF_BINARY_PATH).mtimeMs < srcMtime) {
      execFileSync(
        "clang",
        [
          "-fobjc-arc", "-O2", AVF_SOURCE_PATH,
          "-framework", "Foundation",
          "-framework", "AVFoundation",
          "-framework", "CoreMedia",
          "-framework", "CoreGraphics",
          "-framework", "ImageIO",
          "-framework", "UniformTypeIdentifiers",
          "-o", AVF_BINARY_PATH
        ],
        { encoding: "utf8", timeout: 25000 }
      );
    }
    return { available: true, binaryPath: AVF_BINARY_PATH, error: null };
  } catch (err) {
    return { available: false, binaryPath: null, error: err.message };
  }
}

let cachedDetection = null;

export function detectVideoEngine({ forceRefresh = false } = {}) {
  if (cachedDetection && !forceRefresh) return cachedDetection;

  const ffmpeg = checkFfmpeg();
  if (ffmpeg.available) {
    cachedDetection = {
      available: true,
      activeEngine: "ffmpeg",
      supportedFormats: ["mp4", "mov", "webm"],
      ffmpeg,
      avfoundation: { available: false, error: null }
    };
    return cachedDetection;
  }

  const avf = ensureAvFoundationBinary();
  if (avf.available) {
    cachedDetection = {
      available: true,
      activeEngine: "macos_avfoundation",
      supportedFormats: ["mp4", "mov"],
      ffmpeg,
      avfoundation: { available: true, binaryPath: avf.binaryPath, error: null },
      installHint: "Repair/install FFmpeg (`brew upgrade ffmpeg` on macOS or `apt install ffmpeg` on Linux) to also enable WebM decoding."
    };
    return cachedDetection;
  }

  cachedDetection = {
    available: false,
    activeEngine: null,
    supportedFormats: [],
    ffmpeg,
    avfoundation: avf,
    installHint: "Install FFmpeg (`brew install ffmpeg` / `brew upgrade ffmpeg` on macOS, `apt install ffmpeg` on Ubuntu/Debian)."
  };
  return cachedDetection;
}

function extractWithFfmpeg({
  inputPath,
  outputDir,
  intervalSec,
  maxFrames,
  dedupeThreshold,
  frameMaxWidth,
  thumbMaxWidth
}) {
  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", inputPath],
    { encoding: "utf8", timeout: 15000 }
  );
  if (probe.status !== 0) {
    const err = new Error(`Unable to read video stream: ${(probe.stderr || "corrupted file").trim().slice(0, 180)}`);
    err.code = "CORRUPTED_VIDEO";
    throw err;
  }

  const meta = JSON.parse(probe.stdout || "{}");
  const vStream = (meta.streams || []).find((s) => s.codec_type === "video");
  const durationSec = Number(meta.format?.duration || vStream?.duration || 0);
  if (!vStream || !Number.isFinite(durationSec) || durationSec <= 0) {
    const err = new Error("Video has no readable video stream or valid duration");
    err.code = "CORRUPTED_VIDEO";
    throw err;
  }

  const fpsParts = String(vStream.r_frame_rate || "30/1").split("/");
  const fps = fpsParts.length === 2 && Number(fpsParts[1]) > 0
    ? Number((Number(fpsParts[0]) / Number(fpsParts[1])).toFixed(2))
    : 30;

  fs.mkdirSync(outputDir, { recursive: true });
  const frames = [];
  let sampledCount = 0;
  let duplicateFramesSkipped = 0;
  let prevHash = null;

  const maxTs = Math.max(0, durationSec - 0.05);
  for (let t = 0; t <= maxTs + 0.001 && frames.length < maxFrames; t += intervalSec) {
    const reqSec = Math.min(t, maxTs);
    const tsMs = Math.round(reqSec * 1000);
    const idx = frames.length + 1;

    // Extract 8x8 grayscale raw bytes for perceptual deduplication
    const hashRun = spawnSync(
      "ffmpeg",
      ["-v", "error", "-ss", reqSec.toFixed(3), "-i", inputPath, "-frames:v", "1", "-vf", "scale=8:8,format=gray", "-f", "rawvideo", "-"],
      { maxBuffer: 1024 * 1024, timeout: 15000 }
    );
    if (hashRun.status !== 0 || !hashRun.stdout || hashRun.stdout.length < 64) continue;

    sampledCount += 1;
    const h64 = computeAHash64FromGray64(hashRun.stdout);
    if (prevHash && dedupeThreshold > 0 && hammingDistance64(prevHash, h64) <= dedupeThreshold) {
      duplicateFramesSkipped += 1;
      continue;
    }
    prevHash = h64;

    const frameFile = `frame_${String(idx).padStart(3, "0")}_${tsMs}.jpg`;
    const thumbFile = `thumb_${String(idx).padStart(3, "0")}_${tsMs}.jpg`;
    const framePath = path.join(outputDir, frameFile);
    const thumbPath = path.join(outputDir, thumbFile);

    const frameRun = spawnSync(
      "ffmpeg",
      ["-v", "error", "-y", "-ss", reqSec.toFixed(3), "-i", inputPath, "-frames:v", "1", "-vf", buildLongestEdgeFfmpegFilter(frameMaxWidth), "-q:v", "4", framePath],
      { encoding: "utf8", timeout: 15000 }
    );
    const thumbRun = spawnSync(
      "ffmpeg",
      ["-v", "error", "-y", "-ss", reqSec.toFixed(3), "-i", inputPath, "-frames:v", "1", "-vf", buildLongestEdgeFfmpegFilter(thumbMaxWidth), "-q:v", "5", thumbPath],
      { encoding: "utf8", timeout: 15000 }
    );
    if (frameRun.status !== 0 || thumbRun.status !== 0 || !fs.existsSync(framePath) || !fs.existsSync(thumbPath)) {
      continue;
    }

    const scaledDims = computeLongestEdgeDimensions(vStream.width || frameMaxWidth, vStream.height || frameMaxWidth, frameMaxWidth);
    frames.push({
      index: idx,
      requestedTimestampSec: Number(reqSec.toFixed(3)),
      timestampSec: Number(reqSec.toFixed(3)),
      timestampMs: tsMs,
      timestampFormatted: formatVideoTimestamp(reqSec),
      width: scaledDims.width,
      height: scaledDims.height,
      frameFile,
      thumbFile,
      framePath,
      thumbPath,
      frameBytes: fs.statSync(framePath).size,
      thumbBytes: fs.statSync(thumbPath).size,
      perceptualHash: h64
    });
  }

  if (frames.length === 0) {
    const err = new Error("Unable to decode any frames from video");
    err.code = "CORRUPTED_VIDEO";
    throw err;
  }

  return {
    engine: "ffmpeg",
    durationSec: Number(durationSec.toFixed(3)),
    width: Number(vStream.width) || 0,
    height: Number(vStream.height) || 0,
    fps,
    sampledCount,
    extractedCount: frames.length,
    duplicateFramesSkipped,
    frames
  };
}

function extractWithAvFoundation({
  binaryPath,
  inputPath,
  outputDir,
  intervalSec,
  maxFrames,
  dedupeThreshold,
  frameMaxWidth,
  thumbMaxWidth
}) {
  const run = spawnSync(
    binaryPath,
    [
      inputPath,
      outputDir,
      String(intervalSec),
      String(maxFrames),
      String(dedupeThreshold),
      String(frameMaxWidth),
      String(thumbMaxWidth)
    ],
    { encoding: "utf8", timeout: 60000 }
  );

  let parsed = null;
  try {
    parsed = JSON.parse((run.stdout || "").trim() || "{}");
  } catch {
    parsed = null;
  }

  if (run.status !== 0 || !parsed?.ok) {
    const err = new Error(parsed?.errorMessage || run.stderr?.trim() || "Video frame extraction failed");
    err.code = parsed?.errorCode || "CORRUPTED_VIDEO";
    throw err;
  }

  return {
    engine: parsed.engine || "macos_avfoundation",
    durationSec: parsed.durationSec,
    width: parsed.width,
    height: parsed.height,
    fps: parsed.fps,
    sampledCount: parsed.sampledCount,
    extractedCount: parsed.extractedCount,
    duplicateFramesSkipped: parsed.duplicateFramesSkipped,
    frames: (parsed.frames || []).map((f) => ({
      ...f,
      timestampFormatted: formatVideoTimestamp(f.timestampSec),
      framePath: path.join(outputDir, f.frameFile),
      thumbPath: path.join(outputDir, f.thumbFile)
    }))
  };
}

// Pluggable interface for Mission 15 visual AI analyzers (ingredient, gesture, stage vision models).
// Currently empty by design: Mission 14 performs deterministic frame extraction only (aiVisionApplied: false).
export async function runVisualAnalyzers(frameRecord, analyzers = []) {
  if (!Array.isArray(analyzers) || analyzers.length === 0) {
    return {
      status: "unavailable",
      aiVisionApplied: false,
      modelId: null,
      ingredients: null,
      gestures: null,
      stage: null,
      note: "Frame extracted cleanly. Visual AI models (ingredient/gesture/stage detection) are not enabled yet."
    };
  }
  const outputs = {};
  for (const analyzer of analyzers) {
    if (typeof analyzer?.analyze === "function") {
      outputs[analyzer.id || "custom"] = await analyzer.analyze(frameRecord);
    }
  }
  return { status: "completed", aiVisionApplied: true, modelId: analyzers.map((a) => a.id).join(","), outputs };
}

export async function extractVideoFrames({
  inputPath,
  outputDir,
  mimeType = "",
  intervalSec = 5,
  maxFrames = 24,
  dedupeThreshold = 4,
  frameMaxWidth = 960,
  thumbMaxWidth = 256,
  maxSizeBytes = DEFAULT_MAX_VIDEO_BYTES,
  engineOverride = null
}) {
  if (!inputPath || !fs.existsSync(inputPath)) {
    const err = new Error("Source video file not found");
    err.code = "VIDEO_NOT_FOUND";
    throw err;
  }

  const stat = fs.statSync(inputPath);
  if (stat.size <= 0) {
    const err = new Error("Video file is empty (0 bytes)");
    err.code = "CORRUPTED_VIDEO";
    throw err;
  }
  if (stat.size > maxSizeBytes) {
    const err = new Error(`Video exceeds maximum allowed processing size of ${Math.round(maxSizeBytes / (1024 * 1024))} MB`);
    err.code = "OVERSIZED_VIDEO";
    throw err;
  }

  const ext = path.extname(inputPath).toLowerCase();
  const normMime = String(mimeType || "").toLowerCase();
  if ((ext && !SUPPORTED_EXTENSIONS.has(ext)) || (normMime && !SUPPORTED_MIMES.has(normMime))) {
    const err = new Error(`Unsupported video format (${normMime || ext || "unknown"}). Supported: MP4, MOV, WebM.`);
    err.code = "UNSUPPORTED_FORMAT";
    throw err;
  }

  const detected = detectVideoEngine();
  const chosen = engineOverride || detected.activeEngine;
  if (!chosen) {
    const err = new Error(`No local video extraction engine available. ${detected.installHint}`);
    err.code = "EXTRACTOR_UNAVAILABLE";
    throw err;
  }

  if (chosen === "macos_avfoundation" && (ext === ".webm" || normMime === "video/webm")) {
    const err = new Error("WebM frame extraction requires FFmpeg (`brew upgrade ffmpeg` on macOS). Current fallback engine (macOS AVFoundation) supports MP4 and MOV.");
    err.code = "UNSUPPORTED_FORMAT";
    throw err;
  }

  const safeInterval = Math.max(0.5, Math.min(60, Number(intervalSec) || 5));
  const safeMaxFrames = Math.max(1, Math.min(60, Math.round(Number(maxFrames) || 24)));
  const safeDedupe = Math.max(0, Math.min(16, Math.round(Number(dedupeThreshold) ?? 4)));

  fs.mkdirSync(outputDir, { recursive: true });
  const startedAt = Date.now();
  const raw = chosen === "ffmpeg"
    ? extractWithFfmpeg({
        inputPath,
        outputDir,
        intervalSec: safeInterval,
        maxFrames: safeMaxFrames,
        dedupeThreshold: safeDedupe,
        frameMaxWidth,
        thumbMaxWidth
      })
    : extractWithAvFoundation({
        binaryPath: detected.avfoundation.binaryPath,
        inputPath,
        outputDir,
        intervalSec: safeInterval,
        maxFrames: safeMaxFrames,
        dedupeThreshold: safeDedupe,
        frameMaxWidth,
        thumbMaxWidth
      });

  return {
    ...raw,
    intervalSec: safeInterval,
    dedupeThreshold: safeDedupe,
    processingDurationMs: Date.now() - startedAt,
    aiVisionApplied: false
  };
}
