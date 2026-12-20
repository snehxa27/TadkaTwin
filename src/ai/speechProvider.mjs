import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Free local speech recognition adapter supporting Marathi (mr), Hindi (hi), and English (en)
// via whisper.cpp (`whisper-cli`). Never fabricates transcripts when model weights are absent.

const DEFAULT_MODEL_CANDIDATES = [
  process.env.WHISPER_MODEL_PATH || "",
  path.join(os.homedir(), ".cache", "whisper", "ggml-small.bin"),
  path.join(os.homedir(), ".cache", "whisper", "ggml-base.bin"),
  path.join(os.homedir(), ".cache", "whisper", "ggml-tiny.bin")
].filter(Boolean);

export function detectSpeechEngine({ env = process.env } = {}) {
  const cli = spawnSync("whisper-cli", ["--help"], { encoding: "utf8", timeout: 4000 });
  const cliInstalled = cli.status === 0 || (cli.stderr || cli.stdout || "").includes("whisper-cli");
  const candidates = [env.WHISPER_MODEL_PATH || "", ...DEFAULT_MODEL_CANDIDATES].filter(Boolean);
  const modelPath = candidates.find((p) => fs.existsSync(p)) || null;

  return {
    engine: "whisper.cpp",
    cliInstalled,
    modelDownloaded: Boolean(modelPath),
    modelPath,
    available: cliInstalled && Boolean(modelPath),
    supportedLanguages: ["mr", "hi", "en", "auto"],
    setupHint: !cliInstalled
      ? "Install free whisper.cpp via `brew install whisper-cpp` and download ggml-small.bin (~466 MB) for Marathi/Hindi/English."
      : !modelPath
        ? "whisper-cli is installed! Download the free multilingual GGML model (~466 MB) into ~/.cache/whisper/ggml-small.bin to enable local Marathi/Hindi/English transcription."
        : null
  };
}

export function parseWhisperTimestamps(stdoutText) {
  const segments = [];
  const lines = String(stdoutText || "").split("\n");
  const re = /^\[(\d{2}):(\d{2}):(\d{2}\.\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2}\.\d{3})\]\s*(.+)$/;
  for (const line of lines) {
    const m = re.exec(line.trim());
    if (!m) continue;
    const startSec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const endSec = Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6]);
    const text = m[7].trim();
    if (!text) continue;
    segments.push({
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      text
    });
  }
  return segments;
}

export function alignTranscriptToFrames(segments = [], frames = []) {
  return segments.map((seg) => {
    let bestFrame = null;
    let bestDiff = Infinity;
    for (const f of frames) {
      const diff = Math.abs((f.timestampSec || 0) - seg.startSec);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestFrame = f;
      }
    }
    return {
      ...seg,
      alignedFrameId: bestFrame?.frameId || null,
      alignedTimestampSec: bestFrame?.timestampSec ?? null
    };
  });
}

export function transcribeAudioIfAvailable({ wavPath, language = "auto", frames = [], env = process.env }) {
  const status = detectSpeechEngine({ env });
  if (!status.available) {
    return {
      status: status.cliInstalled ? "model_not_downloaded" : "cli_not_installed",
      engine: "whisper.cpp",
      language,
      segments: [],
      fullTranscript: "",
      note: status.setupHint
    };
  }
  if (!wavPath || !fs.existsSync(wavPath)) {
    return {
      status: "no_audio_wav",
      engine: "whisper.cpp",
      language,
      segments: [],
      fullTranscript: "",
      note: "No 16kHz WAV audio file provided for transcription."
    };
  }

  const run = spawnSync(
    "whisper-cli",
    ["-m", status.modelPath, "-l", language, "-f", wavPath],
    { encoding: "utf8", timeout: 120000 }
  );
  if (run.status !== 0) {
    return {
      status: "failed",
      engine: "whisper.cpp",
      language,
      segments: [],
      fullTranscript: "",
      note: (run.stderr || "whisper-cli failed").trim().slice(0, 200)
    };
  }

  const segments = alignTranscriptToFrames(parseWhisperTimestamps(run.stdout), frames);
  return {
    status: "completed",
    engine: "whisper.cpp",
    modelPath: path.basename(status.modelPath),
    language,
    segments,
    fullTranscript: segments.map((s) => s.text).join(" ")
  };
}
