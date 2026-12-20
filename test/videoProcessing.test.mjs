import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createApp } from "../src/app.mjs";
import { loadConfig } from "../src/config.mjs";
import { createStore } from "../src/db/index.mjs";
import { createVideoProcessingModule } from "../src/modules/videoProcessing.mjs";
import {
  computeAHash64FromGray64,
  detectVideoEngine,
  extractVideoFrames,
  formatVideoTimestamp,
  hammingDistance64,
  runVisualAnalyzers
} from "../src/processing/videoProcessor.mjs";

const TINY_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9
]);

function makeStubExtractor() {
  let runs = 0;
  return {
    getRuns: () => runs,
    async fn({ inputPath, outputDir, intervalSec = 5 }) {
      runs += 1;
      const content = fs.readFileSync(inputPath);
      if (content.toString("utf8").includes("CORRUPT_DATA")) {
        const err = new Error("File has no readable video track or valid duration");
        err.code = "CORRUPTED_VIDEO";
        throw err;
      }
      fs.mkdirSync(outputDir, { recursive: true });
      const timestamps = [0, intervalSec, intervalSec * 2];
      const frames = timestamps.map((ts, idx) => {
        const tsMs = Math.round(ts * 1000);
        const frameFile = `frame_${String(idx + 1).padStart(3, "0")}_${tsMs}.jpg`;
        const thumbFile = `thumb_${String(idx + 1).padStart(3, "0")}_${tsMs}.jpg`;
        const framePath = path.join(outputDir, frameFile);
        const thumbPath = path.join(outputDir, thumbFile);
        fs.writeFileSync(framePath, TINY_JPEG);
        fs.writeFileSync(thumbPath, TINY_JPEG);
        return {
          index: idx + 1,
          requestedTimestampSec: ts,
          timestampSec: ts,
          timestampMs: tsMs,
          timestampFormatted: formatVideoTimestamp(ts),
          width: 480,
          height: 854,
          frameFile,
          thumbFile,
          framePath,
          thumbPath,
          frameBytes: TINY_JPEG.length,
          thumbBytes: TINY_JPEG.length,
          perceptualHash: `${idx + 1}`.repeat(16)
        };
      });
      return {
        engine: "test_stub_extractor",
        durationSec: intervalSec * 2 + 2.5,
        width: 480,
        height: 854,
        fps: 30,
        sampledCount: 4,
        extractedCount: frames.length,
        duplicateFramesSkipped: 1,
        processingDurationMs: 12,
        aiVisionApplied: false,
        frames
      };
    }
  };
}

test("videoProcessor helpers: timestamps, 64-bit perceptual hash, error guards, and honest AI vision hook", async () => {
  assert.equal(formatVideoTimestamp(0), "00:00.0");
  assert.equal(formatVideoTimestamp(5.25), "00:05.3");
  assert.equal(formatVideoTimestamp(65.5), "01:05.5");

  const dark = Buffer.alloc(64, 10);
  const brightHalf = Buffer.alloc(64, 10);
  brightHalf.fill(220, 32);
  const h1 = computeAHash64FromGray64(dark);
  const h2 = computeAHash64FromGray64(brightHalf);
  assert.equal(h1.length, 16);
  assert.equal(hammingDistance64(h1, h1), 0);
  assert.ok(hammingDistance64(h1, h2) >= 20);

  const aiHook = await runVisualAnalyzers({ frameId: "vfr_1" }, []);
  assert.equal(aiHook.aiVisionApplied, false);
  assert.equal(aiHook.status, "unavailable");

  const det = detectVideoEngine();
  assert.equal(typeof det.available, "boolean");

  // Validation error guards
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-vp-err-"));
  try {
    await assert.rejects(
      () => extractVideoFrames({ inputPath: path.join(tmpDir, "missing.mp4"), outputDir: tmpDir }),
      (e) => e.code === "VIDEO_NOT_FOUND"
    );

    const emptyFile = path.join(tmpDir, "empty.mp4");
    fs.writeFileSync(emptyFile, Buffer.alloc(0));
    await assert.rejects(
      () => extractVideoFrames({ inputPath: emptyFile, outputDir: tmpDir }),
      (e) => e.code === "CORRUPTED_VIDEO"
    );

    const txtFile = path.join(tmpDir, "recipe.txt");
    fs.writeFileSync(txtFile, "not a video");
    await assert.rejects(
      () => extractVideoFrames({ inputPath: txtFile, outputDir: tmpDir, mimeType: "text/plain" }),
      (e) => e.code === "UNSUPPORTED_FORMAT"
    );

    const smallMp4 = path.join(tmpDir, "tiny.mp4");
    fs.writeFileSync(smallMp4, Buffer.alloc(1024, 1));
    await assert.rejects(
      () => extractVideoFrames({ inputPath: smallMp4, outputDir: tmpDir, mimeType: "video/mp4", maxSizeBytes: 512 }),
      (e) => e.code === "OVERSIZED_VIDEO"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("videoProcessing lifecycle: queue, extract, link Evidence Timeline, idempotent repeat, force re-run, corrupted handling & isolation", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-vp-mod-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "video-processing-module-test-secret-32-chars!!"
  });
  const store = createStore(config);
  const stub = makeStubExtractor();
  const vp = createVideoProcessingModule({
    store,
    config,
    extractorImpl: stub.fn,
    engineDetector: () => ({ available: true, activeEngine: "test_stub_extractor", supportedFormats: ["mp4", "mov", "webm"] })
  });

  try {
    const userA = { userId: "usr_a" };
    const userB = { userId: "usr_b" };

    // Seed session & uploaded video
    await store.putItem({
      pk: "SESSION#ses_1",
      sk: "META",
      entityType: "SESSION",
      sessionId: "ses_1",
      userId: "usr_a",
      title: "Momo Chutney Test",
      status: "active",
      startedAt: new Date().toISOString()
    });

    const videoRelKey = "users/usr_a/videos/med_vid1.mp4";
    const videoFullPath = path.join(tmpDir, videoRelKey);
    fs.mkdirSync(path.dirname(videoFullPath), { recursive: true });
    fs.writeFileSync(videoFullPath, Buffer.from("FAKE_VALID_MP4_BYTES"));

    await store.putItem({
      pk: "MEDIA#med_vid1",
      sk: "META",
      entityType: "MEDIA",
      mediaId: "med_vid1",
      userId: "usr_a",
      kind: "video",
      purpose: "cooking_video",
      mimeType: "video/mp4",
      sizeBytes: 20,
      fileName: "momo_chutney.mp4",
      s3Bucket: "andaazse7319",
      s3Key: videoRelKey,
      sessionId: "ses_1",
      status: "uploaded",
      createdAt: new Date().toISOString()
    });

    // 1. Cross-user isolation
    await assert.rejects(() => vp.enqueueProcessing("med_vid1", userB, {}, "http://127.0.0.1:3000"), /Not authorized/);

    // 2. Queue-only (simulates Lambda fast path) -> Worker drains queue
    const queued = await vp.enqueueProcessing("med_vid1", userA, { intervalSec: 5, mode: "queue_only" }, "http://127.0.0.1:3000");
    assert.equal(queued.status, "queued");
    assert.equal(queued.reusedExisting, false);

    // Calling again while queued returns alreadyInProgress without duplicating job
    const whileQueued = await vp.enqueueProcessing("med_vid1", userA, { intervalSec: 5, mode: "queue_only" }, "http://127.0.0.1:3000");
    assert.equal(whileQueued.alreadyInProgress, true);
    assert.equal(whileQueued.jobId, queued.jobId);

    const processed = await vp.processQueuedJobs({ limit: 10 });
    assert.equal(processed.length, 1);
    assert.equal(processed[0].status, "completed");
    assert.equal(processed[0].extractedFrameCount, 3);
    assert.equal(processed[0].duplicateFramesSkipped, 1);
    assert.equal(stub.getRuns(), 1);

    // Original video is preserved intact on disk
    assert.equal(fs.readFileSync(videoFullPath, "utf8"), "FAKE_VALID_MP4_BYTES");

    // 3. Structured evidence records + signed local-asset URLs + Evidence Timeline linkage
    const jobDetail = await vp.getJob(queued.jobId, userA, "http://127.0.0.1:3000");
    assert.equal(jobDetail.frames.length, 3);
    const f0 = jobDetail.frames[0];
    assert.ok(f0.frameId.startsWith("vfr_"));
    assert.equal(f0.videoId, "med_vid1");
    assert.equal(f0.timestampSec, 0);
    assert.equal(f0.processingStatus, "extracted");
    assert.equal(f0.evidenceSource, "video_frame_extractor");
    assert.equal(f0.aiVisionApplied, false);
    assert.ok(f0.frameImageUrl.includes("/media/local-asset?token="));
    assert.ok(f0.thumbnailUrl.includes("/media/local-asset?token="));

    // Verify signed token download works and returns real JPEG bytes
    const token = new URL(f0.thumbnailUrl).searchParams.get("token");
    const asset = await vp.handleLocalAssetDownload(token);
    assert.equal(asset.mimeType, "image/jpeg");
    assert.equal(asset.buffer[0], 0xff);
    assert.equal(asset.buffer[1], 0xd8);

    // Verify session Evidence Timeline frames were linked automatically
    const sessionFrames = await store.queryByPk("SESSION#ses_1", { skPrefix: "FRAME#", limit: 50 });
    assert.equal(sessionFrames.length, 3);
    assert.equal(sessionFrames[0].captureSource, "video_keyframe");
    assert.equal(sessionFrames[0].evidenceSource, "video_frame_extractor");

    // 4. Repeat processing without force reuses existing completed job (zero duplicate frames / zero extra extraction!)
    const repeated = await vp.enqueueProcessing("med_vid1", userA, { intervalSec: 5 }, "http://127.0.0.1:3000");
    assert.equal(repeated.reusedExisting, true);
    assert.equal(repeated.jobId, queued.jobId);
    assert.equal(stub.getRuns(), 1);

    // 5. Repeat processing WITH force=true replaces old frames cleanly (still 3 frames, no duplicates!)
    const forced = await vp.enqueueProcessing("med_vid1", userA, { intervalSec: 5, force: true, mode: "sync" }, "http://127.0.0.1:3000");
    assert.equal(forced.status, "completed");
    assert.equal(stub.getRuns(), 2);
    const afterForce = await vp.listVideoFrames("med_vid1", userA, "http://127.0.0.1:3000");
    assert.equal(afterForce.count, 3);
    const sessionFramesAfterForce = await store.queryByPk("SESSION#ses_1", { skPrefix: "FRAME#", limit: 50 });
    assert.equal(sessionFramesAfterForce.length, 3);

    // 6. Corrupted video fails gracefully with structured errorCode & errorMessage
    const corruptRel = "users/usr_a/videos/med_bad.mp4";
    fs.writeFileSync(path.join(tmpDir, corruptRel), Buffer.from("CORRUPT_DATA_BYTES"));
    await store.putItem({
      pk: "MEDIA#med_bad",
      sk: "META",
      entityType: "MEDIA",
      mediaId: "med_bad",
      userId: "usr_a",
      kind: "video",
      purpose: "cooking_video",
      mimeType: "video/mp4",
      sizeBytes: 18,
      fileName: "broken.mp4",
      s3Bucket: "andaazse7319",
      s3Key: corruptRel,
      status: "uploaded",
      createdAt: new Date().toISOString()
    });
    const failedJob = await vp.enqueueProcessing("med_bad", userA, { mode: "sync" }, "http://127.0.0.1:3000");
    assert.equal(failedJob.status, "failed");
    assert.equal(failedJob.errorCode, "CORRUPTED_VIDEO");
    assert.match(failedJob.errorMessage, /no readable video track/i);

    // 7. Job history lists all jobs cleanly
    const hist = await vp.listJobs(userA, { limit: 20 });
    assert.equal(hist.items.length, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("videoProcessing HTTP API routes: auth protection, /media/:id/process, /video-jobs, /media/:id/frames", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-vp-api-"));
  const app = createApp({
    config: loadConfig({
      NODE_ENV: "test",
      STORAGE_BACKEND: "local",
      LOCAL_DATA_FILE: "memory",
      LOCAL_STORAGE_DIR: tmpDir,
      JWT_SECRET: "video-processing-api-test-secret-32-chars!!"
    })
  });

  const call = async (method, rawPath, { token, body } = {}) => {
    const [p, qs = ""] = rawPath.split("?");
    const res = await app.handler({
      version: "2.0",
      rawPath: p,
      rawQueryString: qs,
      headers: {
        host: "127.0.0.1:3000",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {})
      },
      requestContext: { http: { method, path: p, sourceIp: "127.0.0.1" } },
      body: body ? JSON.stringify(body) : null
    });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };

  try {
    // Unauthenticated rejected
    assert.equal((await call("GET", "/video-jobs")).status, 401);

    const reg = await call("POST", "/auth/register", {
      body: { name: "Vid API Cook", email: "vidapi@pune.in", password: "Password123!" }
    });
    const token = reg.json.data.tokens.accessToken;

    const prep = await call("POST", "/media/prepare-video", {
      token,
      body: { mimeType: "video/mp4", sizeBytes: 120, fileName: "clip.mp4", purpose: "cooking_video" }
    });
    const mediaId = prep.json.data.media.mediaId;

    // Cannot process before upload is confirmed
    const beforeConfirm = await call("POST", `/media/${mediaId}/process`, { token, body: { mode: "queue_only" } });
    assert.equal(beforeConfirm.status, 409);

    // Confirm and queue (queue_only works cleanly even in sandbox / Lambda)
    await call("POST", `/media/${mediaId}/confirm`, { token, body: {} });
    const queued = await call("POST", `/media/${mediaId}/process`, { token, body: { intervalSec: 5, mode: "queue_only" } });
    assert.equal(queued.status, 202);
    assert.equal(queued.json.data.status, "queued");

    const jobs = await call("GET", "/video-jobs", { token });
    assert.equal(jobs.status, 200);
    assert.equal(jobs.json.data.items.length, 1);

    const detail = await call("GET", `/video-jobs/${queued.json.data.jobId}`, { token });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.data.mediaId, mediaId);

    const frames = await call("GET", `/media/${mediaId}/frames`, { token });
    assert.equal(frames.status, 200);
    assert.equal(frames.json.data.aiVisionApplied, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("videoProcessing resilience: stale-job recovery, duplicate prevention, workerHint clearing, live progress heartbeat & partial frame reuse", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-vp-recover-"));
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: "memory",
    LOCAL_STORAGE_DIR: tmpDir,
    JWT_SECRET: "video-recovery-test-secret-at-least-32-chars!!"
  });
  const baseStore = createStore(config);

  // Spy on VIDEO_JOB META writes to verify live extractedFrameCount & updatedAt heartbeats + workerHint clearing
  const progressSnapshots = [];
  const store = {
    ...baseStore,
    async putItem(item) {
      if (item.entityType === "VIDEO_JOB" && item.status === "processing") {
        progressSnapshots.push({
          jobId: item.jobId,
          extractedFrameCount: item.extractedFrameCount,
          workerHint: item.workerHint,
          updatedAt: item.updatedAt
        });
      }
      return baseStore.putItem(item);
    }
  };

  const stub = makeStubExtractor();
  const vp = createVideoProcessingModule({
    store,
    config,
    staleJobTimeoutMs: 5000,
    extractorImpl: stub.fn,
    engineDetector: () => ({ available: true, activeEngine: "test_stub_extractor", supportedFormats: ["mp4", "mov", "webm"] })
  });

  try {
    const user = { userId: "usr_rec" };
    const videoRelKey = "users/usr_rec/videos/med_rec.mp4";
    const videoFullPath = path.join(tmpDir, videoRelKey);
    fs.mkdirSync(path.dirname(videoFullPath), { recursive: true });
    fs.writeFileSync(videoFullPath, Buffer.from("FAKE_VALID_MP4_BYTES"));

    await store.putItem({
      pk: "MEDIA#med_rec",
      sk: "META",
      entityType: "MEDIA",
      mediaId: "med_rec",
      userId: user.userId,
      kind: "video",
      purpose: "cooking_video",
      mimeType: "video/mp4",
      sizeBytes: 20,
      fileName: "momo_chutney.mp4",
      s3Bucket: "andaazse7319",
      s3Key: videoRelKey,
      status: "uploaded",
      createdAt: new Date().toISOString()
    });

    // 1. Fresh active processing job prevents duplicate enqueue
    const freshTs = new Date().toISOString();
    const freshJobId = "vjob_freshactive01";
    const freshJob = {
      pk: `VIDEO_JOB#${freshJobId}`,
      sk: "META",
      entityType: "VIDEO_JOB",
      jobId: freshJobId,
      mediaId: "med_rec",
      userId: user.userId,
      status: "processing",
      intervalSec: 5,
      maxFrames: 24,
      dedupeThreshold: 4,
      workerHint: "Stale hint",
      createdAt: freshTs,
      startedAt: freshTs,
      updatedAt: freshTs
    };
    await baseStore.putItem(freshJob);
    await baseStore.putItem({
      ...freshJob,
      pk: "MEDIA#med_rec",
      sk: `VIDEO_JOB#${freshTs}#${freshJobId}`,
      entityType: "MEDIA_VIDEO_JOB_INDEX"
    });

    const dupGuard = await vp.enqueueProcessing("med_rec", user, { mode: "queue_only" });
    assert.equal(dupGuard.alreadyInProgress, true);
    assert.equal(dupGuard.jobId, freshJobId);

    // 2. Simulate worker interruption (updatedAt older than staleJobTimeoutMs) + 2 partially extracted frames saved before crash
    const staleTs = new Date(Date.now() - 60_000).toISOString();
    await baseStore.putItem({ ...freshJob, updatedAt: staleTs });
    await baseStore.putItem({
      ...freshJob,
      pk: "MEDIA#med_rec",
      sk: `VIDEO_JOB#${freshTs}#${freshJobId}`,
      entityType: "MEDIA_VIDEO_JOB_INDEX",
      updatedAt: staleTs
    });

    // Seed 2 valid existing frames (t=0s and t=5s) from the interrupted worker
    for (const [idx, tsSec] of [[1, 0], [2, 5]]) {
      const fKey = `users/usr_rec/frames/med_rec/pre_frame_${idx}.jpg`;
      const tKey = `users/usr_rec/frames/med_rec/pre_thumb_${idx}.jpg`;
      fs.mkdirSync(path.dirname(path.join(tmpDir, fKey)), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, fKey), TINY_JPEG);
      fs.writeFileSync(path.join(tmpDir, tKey), TINY_JPEG);
      await baseStore.putItem({
        pk: "MEDIA#med_rec",
        sk: `EXTRACTED_FRAME#${String(tsSec * 100).padStart(9, "0")}#vfr_prev_${idx}`,
        entityType: "EXTRACTED_FRAME",
        frameId: `vfr_prev_${idx}`,
        videoId: "med_rec",
        mediaId: "med_rec",
        jobId: freshJobId,
        userId: user.userId,
        timestampSec: tsSec,
        timestampMs: tsSec * 1000,
        timestampFormatted: formatVideoTimestamp(tsSec),
        imageLocation: { storageProvider: "local", bucket: "andaazse7319", key: fKey },
        thumbnailLocation: { storageProvider: "local", bucket: "andaazse7319", key: tKey },
        s3Key: fKey,
        thumbS3Key: tKey,
        processingStatus: "extracted",
        evidenceSource: "video_frame_extractor",
        createdAt: staleTs
      });
    }

    // Enqueue recovers stale job cleanly and queues a new job
    const recovered = await vp.enqueueProcessing("med_rec", user, { intervalSec: 5, mode: "queue_only" });
    assert.equal(recovered.alreadyInProgress, false);
    assert.equal(recovered.status, "queued");
    assert.notEqual(recovered.jobId, freshJobId);

    const oldMeta = await baseStore.getItem(`VIDEO_JOB#${freshJobId}`, "META");
    assert.equal(oldMeta.status, "failed");
    assert.equal(oldMeta.errorCode, "WORKER_INTERRUPTED");
    assert.equal(oldMeta.workerHint, null);

    // Seed a workerHint on the newly queued job (simulating Lambda-queued job) to verify worker clears it on pickup
    const queuedMeta = await baseStore.getItem(`VIDEO_JOB#${recovered.jobId}`, "META");
    await baseStore.putItem({ ...queuedMeta, workerHint: "Queued for out-of-band video worker" });

    // 3. Process the recovered job -> clears workerHint, updates live progress, reuses the 2 valid frames, uploads only the 3rd
    const [done] = await vp.processQueuedJobs({ limit: 5 });
    assert.equal(done.status, "completed");
    assert.equal(done.workerHint, null);
    assert.equal(done.extractedFrameCount, 3);
    assert.equal(done.reusedFrameCount, 2);

    // Live progress heartbeat snapshots recorded 0 -> 1 -> 2 -> 3 with workerHint cleared on every write
    const counts = progressSnapshots.filter((s) => s.jobId === recovered.jobId).map((s) => s.extractedFrameCount);
    assert.deepEqual(counts, [0, 1, 2, 3]);
    assert.ok(progressSnapshots.filter((s) => s.jobId === recovered.jobId).every((s) => s.workerHint === null));

    // Existing 2 frameIds preserved intact with zero duplicate records (total 3 frames)
    const listed = await vp.listVideoFrames("med_rec", user, "http://127.0.0.1:3000");
    assert.equal(listed.count, 3);
    assert.ok(listed.frames.some((f) => f.frameId === "vfr_prev_1"));
    assert.ok(listed.frames.some((f) => f.frameId === "vfr_prev_2"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
