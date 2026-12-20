import { esc, renderCookNowSubnav, renderEmpty, renderErrorBox, renderLoading, showToast, statusBadge } from "../ui/dom.mjs";

const IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_MIMES = ["video/mp4", "video/quicktime", "video/webm"];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

const EXT_TO_MIME = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp"
};

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function resolveMediaMimeType(file) {
  const raw = String(file?.type || "").trim().toLowerCase();
  if (raw && raw !== "application/octet-stream") return raw;
  // Mobile/desktop browsers sometimes report empty or generic octet-stream for .mp4/.mov clips; infer from extension.
  const name = String(file?.name || "").toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? (EXT_TO_MIME[name.slice(dot)] || raw) : raw;
}

export function validateSelectedMediaFile(file, kind) {
  if (!file) return `Please select a ${kind} file to upload.`;
  const mime = resolveMediaMimeType(file);
  const allowed = kind === "video" ? VIDEO_MIMES : IMAGE_MIMES;
  const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (!allowed.includes(mime)) {
    return `Unsupported ${kind} MIME type "${mime || "unknown"}". Allowed: ${allowed.join(", ")}`;
  }
  if (file.size <= 0) return "Selected file is empty.";
  if (file.size > maxBytes) {
    return `File exceeds maximum ${kind} limit of ${Math.round(maxBytes / (1024 * 1024))} MB.`;
  }
  return null;
}

function verificationBadge(status) {
  if (status === "confirmed") return `<span class="badge badge-green">✓ Confirmed</span>`;
  if (status === "corrected") return `<span class="badge badge-saffron">✎ Corrected</span>`;
  if (status === "rejected") return `<span class="badge badge-danger">✕ Rejected</span>`;
  return `<span class="badge">Unverified Prediction</span>`;
}

function openFrameInspectDialog(frame) {
  const dialog = globalThis.document?.getElementById("app-dialog");
  if (!dialog) return;
  const aiDone = Boolean(frame.aiVisionApplied || frame.aiAnalysis?.aiVisionApplied);
  dialog.innerHTML = `
    <div class="stack">
      <div class="row-between">
        <div>
          <span class="eyebrow">Extracted Video Frame</span>
          <h3 style="margin:0.15rem 0 0">Timestamp ${esc(frame.timestampFormatted || `${frame.timestampSec}s`)}</h3>
        </div>
        <button id="close-frame-dialog" class="btn btn-secondary btn-sm" type="button">Close</button>
      </div>
      ${frame.frameImageUrl ? `<img class="frame-modal-img" src="${esc(frame.frameImageUrl)}" alt="Extracted video frame at ${esc(frame.timestampFormatted || frame.timestampSec)}" />` : ""}
      <div class="row">
        <span class="badge badge-green">${esc(frame.processingStatus || "extracted")}</span>
        <span class="badge">${esc(frame.evidenceSource || "video_frame_extractor")}</span>
        ${frame.extractionEngine ? `<span class="badge badge-saffron">${esc(frame.extractionEngine)}</span>` : ""}
        <span class="badge ${aiDone ? "badge-green" : ""}">${aiDone ? `AI Vision: ${esc(frame.aiAnalysis?.modelId || "Analyzed")}` : "AI Vision: Not yet analyzed"}</span>
      </div>
      ${frame.aiAnalysis?.sceneSummary ? `<div class="alert alert-info"><strong>AI Scene Observation:</strong> ${esc(frame.aiAnalysis.sceneSummary)}</div>` : ""}
      <div class="card" style="padding:0.75rem;background:var(--bg-warm-tint);font-size:0.82rem">
        <div><strong>Frame ID:</strong> <span class="mono">${esc(frame.frameId)}</span></div>
        <div><strong>Video ID:</strong> <span class="mono">${esc(frame.videoId || frame.mediaId)}</span></div>
        <div><strong>Exact Timestamp:</strong> <span class="mono">${esc(frame.timestampSec)}s (${esc(frame.timestampMs)} ms)</span></div>
        ${frame.width ? `<div><strong>Dimensions:</strong> <span class="mono">${esc(frame.width)} &times; ${esc(frame.height)}</span> &middot; <strong>Size:</strong> ${esc(formatFileSize(frame.frameBytes || 0))}</div>` : ""}
        ${frame.imageLocation?.key || frame.s3Key ? `<div style="word-break:break-all"><strong>Storage Key:</strong> <span class="mono">${esc(frame.imageLocation?.key || frame.s3Key || "")}</span></div>` : ""}
        <div><strong>Created:</strong> <span class="mono">${esc(frame.createdAt || "")}</span></div>
      </div>
    </div>
  `;
  dialog.querySelector("#close-frame-dialog")?.addEventListener("click", () => dialog.close());
  dialog.showModal?.();
}

export async function renderMediaView({ container, store, api, navigate, defaultKind = "image", signal = null }) {
  container.innerHTML = renderLoading("Loading kitchen media library...");
  let mediaItems = [];
  let sessions = [];
  let videoJobs = [];
  let activeJob = null;
  let activeAnalysis = null;
  let aiProvidersInfo = null;
  let inspectedMedia = null;
  let editingObsId = null;
  let draftNoticeHtml = "";
  let selectedKind = defaultKind === "video" ? "video" : "image";
  let frameIntervalSec = 5;
  let aiFrameLimit = 6;
  let errorMsg = "";
  let pollTimer = null;
  let aiPollTimer = null;
  let disposed = false;

  function stopPolling() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  }
  function stopAiPolling() {
    if (aiPollTimer) { clearTimeout(aiPollTimer); aiPollTimer = null; }
  }
  function isActive() {
    if (disposed || signal?.aborted) return false;
    if (typeof container?.isConnected === "boolean" && !container.isConnected) return false;
    return true;
  }
  function cleanup() {
    disposed = true;
    stopPolling();
    stopAiPolling();
  }
  signal?.addEventListener?.("abort", cleanup, { once: true });

  async function loadAnalysisForMedia(mediaId) {
    if (!mediaId || store.isDemoMode()) return;
    try {
      activeAnalysis = await api.getVideoAnalysis(mediaId);
    } catch {
      activeAnalysis = null;
    }
  }

  async function load() {
    if (store.isDemoMode()) {
      mediaItems = store.getState().demo.media;
      sessions = store.getState().demo.sessions;
      videoJobs = [];
      activeAnalysis = null;
    } else {
      try {
        const [mRes, sRes, jRes, pRes] = await Promise.all([
          api.listMedia({ limit: 30 }),
          api.listSessions({ limit: 20 }),
          api.listVideoJobs({ limit: 20 }).catch(() => ({ items: [] })),
          api.listAiProviders().catch(() => null)
        ]);
        mediaItems = mRes.items || [];
        sessions = sRes.items || [];
        videoJobs = jRes.items || [];
        aiProvidersInfo = pRes;
        if (!activeJob && videoJobs.length > 0 && selectedKind === "video") {
          try {
            activeJob = await api.getVideoJob(videoJobs[0].jobId);
            await loadAnalysisForMedia(activeJob.mediaId);
          } catch { /* ignore */ }
        }
      } catch (err) {
        errorMsg = err.message;
      }
    }
  }
  await load();
  if (!isActive()) return cleanup;

  const defaultSessionId = sessions.find((s) => s.status === "active")?.sessionId || "";

  async function pollJobUntilDone(jobId, uploadMsg) {
    stopPolling();
    if (!isActive()) return;
    const check = async (attempt = 0) => {
      if (!isActive() || attempt > 25) {
        stopPolling();
        return;
      }
      try {
        const job = await api.getVideoJob(jobId);
        if (!isActive()) return;
        activeJob = job;
        const jRes = await api.listVideoJobs({ limit: 20 }).catch(() => ({ items: videoJobs }));
        if (!isActive()) return;
        videoJobs = jRes.items || videoJobs;
        draw(uploadMsg);
        if ((job.status === "queued" || job.status === "processing") && isActive()) {
          pollTimer = setTimeout(() => check(attempt + 1), 900);
        }
      } catch {
        stopPolling();
      }
    };
    pollTimer = setTimeout(() => check(0), 600);
  }

  async function pollAiJobUntilDone(jobId, mediaId, uploadMsg) {
    stopAiPolling();
    if (!isActive()) return;
    let consecutiveErrors = 0;
    const check = async (attempt = 0) => {
      if (!isActive() || attempt > 300) {
        stopAiPolling();
        return;
      }
      try {
        const job = await api.getAiJob(jobId, { lightweight: true });
        if (!isActive()) return;
        consecutiveErrors = 0;
        if (job.status === "queued" || job.status === "analyzing") {
          activeAnalysis = job.partialAnalysis || job.analysis || activeAnalysis;
          if (!editingObsId) draw(uploadMsg);
          if (isActive()) {
            aiPollTimer = setTimeout(() => check(attempt + 1), 4000);
          }
          return;
        }
        activeAnalysis = job.analysis || (await api.getVideoAnalysis(mediaId));
        if (!isActive()) return;
        if (activeJob && activeJob.mediaId === mediaId) {
          activeJob = await api.getVideoJob(activeJob.jobId).catch(() => activeJob);
          if (!isActive()) return;
        }
        draw(uploadMsg);
        if (job.status === "completed") {
          showToast(`AI analysis finished (${job.observationsCount || 0} observations)!`, "success");
        } else if (job.status === "failed") {
          showToast(`AI analysis failed: ${job.errorMessage || "Error"}`, "error");
        }
      } catch {
        if (!isActive()) return;
        consecutiveErrors += 1;
        if (consecutiveErrors <= 5 && isActive()) {
          aiPollTimer = setTimeout(() => check(attempt + 1), 4500);
        } else {
          stopAiPolling();
        }
      }
    };
    aiPollTimer = setTimeout(() => check(0), 1500);
  }

  async function triggerVideoExtraction(mediaId, { force = false, uploadMsg = "" } = {}) {
    if (store.isDemoMode()) {
      showToast("Demo Mode cannot run real video frame extraction.", "info");
      return;
    }
    try {
      const job = await api.processVideo(mediaId, { intervalSec: frameIntervalSec, force });
      if (!isActive()) return;
      activeJob = job.frames ? job : await api.getVideoJob(job.jobId);
      if (!isActive()) return;
      await loadAnalysisForMedia(mediaId);
      if (!isActive()) return;
      const jRes = await api.listVideoJobs({ limit: 20 }).catch(() => ({ items: videoJobs }));
      if (!isActive()) return;
      videoJobs = jRes.items || videoJobs;
      draw(uploadMsg);
      if (activeJob.status === "queued" || activeJob.status === "processing") {
        showToast("Video queued for frame extraction...", "info");
        pollJobUntilDone(activeJob.jobId, uploadMsg);
      } else if (activeJob.status === "completed") {
        showToast(
          job.reusedExisting
            ? `Reused ${activeJob.extractedFrameCount} previously extracted frames.`
            : `Extracted ${activeJob.extractedFrameCount} timestamped frames!`,
          "success"
        );
      } else if (activeJob.status === "failed") {
        showToast(`Frame extraction failed: ${activeJob.errorMessage || "Unknown error"}`, "error");
      }
    } catch (err) {
      if (!isActive()) return;
      showToast(err.message, "error");
      draw(renderErrorBox(`Could not start video frame extraction: ${err.message}`));
    }
  }

  async function triggerAiAnalysis(mediaId, { force = false, uploadMsg = "" } = {}) {
    if (store.isDemoMode()) {
      showToast("Demo Mode does not run AI vision inference.", "info");
      return;
    }
    try {
      const job = await api.analyzeVideo(mediaId, { maxFramesToAnalyze: aiFrameLimit, force });
      if (!isActive()) return;
      await loadAnalysisForMedia(mediaId);
      if (!isActive()) return;
      draw(uploadMsg);
      if (job.status === "queued" || job.status === "analyzing") {
        showToast(
          job.workerHint ? "Queued for local AI worker (npm run worker:video)." : `Analyzing up to ${aiFrameLimit} frames with ${job.modelId || "local VLM"}...`,
          "info"
        );
        pollAiJobUntilDone(job.jobId, mediaId, uploadMsg);
      } else if (job.status === "completed") {
        showToast(
          job.reusedExisting
            ? `Reused verified AI analysis (${job.observationsCount || 0} observations).`
            : `AI Vision analysis complete (${job.observationsCount || 0} observations)!`,
          "success"
        );
      } else if (job.status === "failed") {
        showToast(`AI analysis failed: ${job.errorMessage || "Unknown error"}`, "error");
      }
    } catch (err) {
      if (!isActive()) return;
      showToast(err.message, "error");
      draw(renderErrorBox(`AI analysis error: ${err.message}`));
    }
  }

  function renderAiVisionSection() {
    if (selectedKind !== "video") return "";

    if (store.isDemoMode()) {
      return `
        <section class="card stack" id="ai-vision-panel">
          <div class="row-between">
            <div>
              <span class="eyebrow">Multimodal Cooking Intelligence</span>
              <h2 style="margin:0.15rem 0 0">AI Video Analysis</h2>
            </div>
            <span class="badge">Demo Mode</span>
          </div>
          <div class="alert alert-info">
            Real AI vision analysis runs locally via free open-source Ollama VLM (<span class="mono">qwen3.5:2b</span>) or a configured NVIDIA Nemotron endpoint and never displays fake detections.
            Switch to <strong>Local Backend</strong> in <a href="#/settings">Settings</a> to analyse an uploaded video.
          </div>
        </section>
      `;
    }

    const activeProvider = aiProvidersInfo?.activeVisionProvider;
    const job = activeAnalysis?.latestJob;
    const summary = activeAnalysis?.summary || { ingredients: [], utensils: [], textEvidence: [], actions: [], stages: [], verificationCounts: {} };
    const observations = activeAnalysis?.observations || [];

    const resolveCertaintyBand = (item) => {
      if (item.category === "text_evidence" || item.evidenceBasis === "text_only") return "text_only";
      // Cross-check persisted observations when summary comes from an older Lambda without confidenceBand/visibilityState.
      const matchedObs = !item.confidenceBand && item.frameIds?.length
        ? observations.find((o) => o.category === item.category && item.frameIds.includes(o.frameId) && String(o.correctedLabel || o.label || "").toLowerCase() === String(item.label || "").toLowerCase())
        : null;
      const src = matchedObs || item;
      const conf = Number(src.confidence ?? item.maxConfidence ?? item.confidence ?? 0);
      const visState = src.visibilityState || (src.visibility === "partial" ? "partially_visible" : src.visibility === "ambiguous" ? "uncertain" : "clearly_visible");
      if (src.confidenceBand) return src.confidenceBand;
      if (visState === "uncertain" || conf <= 0.45) return "low";
      if (visState === "partially_visible" || src.isAmbiguous || conf <= 0.62) return "medium";
      return "high";
    };

    const formatCertainty = (item) => {
      const band = resolveCertaintyBand(item);
      const labels = {
        high: "Clearly visible (est.)",
        medium: "Partially visible",
        low: "Uncertain — verify",
        text_only: "Text only (unconfirmed)"
      };
      return labels[band] || "Uncertain";
    };
    // Derive textEvidence from observations when talking to an older deployed Lambda whose summary omits textEvidence.
    const textEvidenceSummary = summary.textEvidence?.length
      ? summary.textEvidence
      : observations
          .filter((o) => o.category === "text_evidence" && o.verificationStatus !== "rejected")
          .map((o) => ({ label: o.correctedLabel || o.label, firstTimestampFormatted: o.timestampFormatted }));
    const targetMediaId = activeAnalysis?.mediaId || activeJob?.mediaId || mediaItems.find((m) => m.kind === "video" && m.status === "uploaded")?.mediaId || null;

    const totalFrames = job?.totalFramesToAnalyze || aiFrameLimit;
    const doneFrames = job?.framesAnalyzed || 0;
    const pct = totalFrames > 0 ? Math.min(100, Math.round((doneFrames / totalFrames) * 100)) : 0;

    return `
      <section class="card card-flagship stack" id="ai-vision-panel">
        <div class="row-between">
          <div>
            <span class="eyebrow">Multimodal Cooking Intelligence (Model Predictions)</span>
            <h2 style="margin:0.15rem 0 0">AI Video Analysis — Ingredients, Utensils &amp; Stages</h2>
          </div>
          <div class="row">
            ${activeProvider
              ? `<span class="badge badge-green">Provider: ${esc(activeProvider.modelId)} (${esc(activeProvider.id)})</span>`
              : job?.modelId
                ? `<span class="badge badge-green">Model: ${esc(job.modelId)} (${esc(job.provider || "local")})</span>`
                : `<span class="badge badge-saffron">No local VLM active</span>`}
            ${job ? statusBadge(job.status) : `<span class="badge">Not analyzed</span>`}
          </div>
        </div>

        <div class="row-between">
          <div class="row">
            <label for="ai-frame-limit" class="muted" style="font-size:0.84rem">Frames to analyse:</label>
            <select id="ai-frame-limit" style="width:auto;padding:0.35rem 0.65rem;border-radius:999px;border:1px solid var(--border-strong);background:#fff">
              <option value="3" ${aiFrameLimit === 3 ? "selected" : ""}>3 key frames (faster)</option>
              <option value="6" ${aiFrameLimit === 6 ? "selected" : ""}>6 key frames (balanced)</option>
              <option value="11" ${aiFrameLimit === 11 ? "selected" : ""}>Up to 11 frames (full)</option>
            </select>
          </div>
          <div class="row">
            ${targetMediaId ? `
              <button id="btn-analyse-video" class="btn btn-primary btn-sm" type="button" ${job?.status === "analyzing" ? "disabled" : ""}>
                ${job?.status === "completed" ? "Analyse Video (Reuse / Refresh)" : "Analyse Video"}
              </button>
              ${job?.status === "completed" || job?.status === "failed" ? `
                <button id="btn-reanalyse-video" class="btn btn-secondary btn-sm" type="button">Force Re-analyse</button>
              ` : ""}
            ` : ""}
          </div>
        </div>

        ${job?.status === "queued" || job?.status === "analyzing" ? `
          <div class="alert alert-info stack" style="gap:0.5rem">
            <div class="row-between">
              <strong>AI Vision ${esc(job.status)}: ${esc(doneFrames)} / ${esc(totalFrames)} frames analysed</strong>
              <span class="mono">${pct}%</span>
            </div>
            <div class="meter-track"><div class="meter-fill" style="width:${Math.max(8, pct)}%"></div></div>
            <p class="field-hint" style="margin:0;color:inherit">
              ${job.workerHint ? esc(job.workerHint) : `Running real neural inference on ${esc(job.modelId || "local VLM")} (~45s/frame on 8 GB Mac M1 GPU). Progress updates automatically.`}
            </p>
            <div><button id="btn-refresh-ai" class="btn btn-secondary btn-sm" type="button">Refresh Progress</button></div>
          </div>
        ` : ""}

        ${job?.status === "failed" ? renderErrorBox(`${job.errorCode || "AI_ANALYSIS_FAILED"}: ${job.errorMessage || "AI analysis failed."}`) : ""}

        ${job?.status === "completed" || (job?.status === "analyzing" && doneFrames > 0) ? `
          <div class="row">
            ${job?.status === "analyzing" ? `<span class="badge badge-saffron">Live Progressive Results (${esc(doneFrames)}/${esc(totalFrames)} frames)</span>` : ""}
            <span class="badge badge-green">Model: ${esc(job.modelVersion || job.modelId)}</span>
            <span class="badge">Provenance: model_prediction</span>
            <span class="badge">${esc(job.framesAnalyzed)} frames analysed</span>
            ${job.cachedFramesReused ? `<span class="badge badge-green">${esc(job.cachedFramesReused)} cached reused</span>` : ""}
            ${job.temporalFramesCount ? `<span class="badge badge-saffron">${esc(job.temporalFramesCount)} with 2-frame temporal context</span>` : ""}
            ${job.nearbyDuplicatesSkipped ? `<span class="badge">${esc(job.nearbyDuplicatesSkipped)} nearby dupes skipped</span>` : ""}
            <span class="badge">${esc(observations.length)} observations</span>
            ${job.avgLatencyMs ? `<span class="badge">Avg ${(job.avgLatencyMs / 1000).toFixed(1)}s/frame</span>` : ""}
          </div>

          <div class="grid-2">
            <div class="card stack" style="padding:0.9rem">
              <h3 style="margin:0">1. Ingredients (${summary.ingredients.length})</h3>
              ${summary.ingredients.length === 0
                ? `<p class="muted" style="margin:0;font-size:0.84rem">Not detected visually.</p>`
                : summary.ingredients.map((i) => `
                  <div class="row-between" style="border-bottom:1px solid var(--border);padding-bottom:0.35rem">
                    <div>
                      <strong>${esc(i.label)}</strong>
                      ${i.visibilityState && i.visibilityState !== "clearly_visible" ? `<span class="badge badge-saffron">${esc(i.visibilityState.replace(/_/g, " "))}</span>` : ""}
                      ${i.approxQuantity ? `<div class="field-hint">${esc(i.approxQuantity)}</div>` : ""}
                      <div class="field-hint">${esc(i.firstTimestampFormatted)} &middot; ${esc(i.evidenceSamples[0] || "")}</div>
                    </div>
                    <span class="badge ${resolveCertaintyBand(i) === "high" ? "badge-green" : "badge-saffron"}" title="Heuristic model certainty (not calibrated probability)">${esc(formatCertainty(i))}</span>
                  </div>
                `).join("")}
              ${textEvidenceSummary.length ? `
                <div class="alert alert-info" style="padding:0.5rem 0.65rem;font-size:0.78rem;margin-top:0.25rem">
                  <strong>On-Screen Text / Label Evidence (not visually confirmed):</strong>
                  ${textEvidenceSummary.map((t) => `<span class="badge" style="margin-left:0.25rem">"${esc(t.label)}" (${esc(t.firstTimestampFormatted)})</span>`).join("")}
                </div>
              ` : ""}
            </div>

            <div class="card stack" style="padding:0.9rem">
              <h3 style="margin:0">2. Utensils (${summary.utensils.length})</h3>
              ${summary.utensils.length === 0
                ? `<p class="muted" style="margin:0;font-size:0.84rem">Not detected visually.</p>`
                : summary.utensils.map((u) => `
                  <div class="row-between" style="border-bottom:1px solid var(--border);padding-bottom:0.35rem">
                    <div>
                      <strong>${esc(u.label)}</strong>
                      ${u.visibilityState && u.visibilityState !== "clearly_visible" ? `<span class="badge badge-saffron">${esc(u.visibilityState.replace(/_/g, " "))}</span>` : ""}
                      <div class="field-hint">${esc(u.firstTimestampFormatted)} &middot; ${esc(u.evidenceSamples[0] || "")}</div>
                    </div>
                    <span class="badge ${resolveCertaintyBand(u) === "high" ? "badge-green" : "badge-saffron"}" title="Heuristic model certainty (not calibrated probability)">${esc(formatCertainty(u))}</span>
                  </div>
                `).join("")}
            </div>

            <div class="card stack" style="padding:0.9rem">
              <h3 style="margin:0">3. Cooking Actions (${summary.actions.length})</h3>
              ${summary.actions.length === 0
                ? `<p class="muted" style="margin:0;font-size:0.84rem">No verified cooking motion detected (static scenes are honestly marked none).</p>`
                : summary.actions.map((a) => `
                  <div class="row-between" style="border-bottom:1px solid var(--border);padding-bottom:0.35rem">
                    <div>
                      <strong>${esc(a.label)}</strong>
                      ${a.temporalVerified ? `<span class="badge badge-green">2-frame temporal</span>` : ""}
                      <div class="field-hint">${esc(a.firstTimestampFormatted)} &middot; ${esc(a.evidenceSamples[0] || "")}</div>
                    </div>
                    <span class="badge">${Math.round(a.maxConfidence * 100)}%</span>
                  </div>
                `).join("")}
            </div>

            <div class="card stack" style="padding:0.9rem">
              <h3 style="margin:0">4. Cooking Stages (${summary.stages.length})</h3>
              <div class="row">
                ${summary.stages.length === 0
                  ? `<span class="muted" style="font-size:0.84rem">No visual stages detected.</span>`
                  : summary.stages.map((s) => `<span class="badge badge-terracotta">${esc(s.label.replace(/_/g, " "))} (${Math.round(s.maxConfidence * 100)}%)</span>`).join("")}
              </div>
              ${activeAnalysis?.deterministicSupport?.stageProgression?.length ? `
                <div class="alert alert-info" style="padding:0.55rem 0.7rem;font-size:0.78rem;margin-top:0.25rem">
                  <strong>Deterministic Supporting Timeline (${esc(activeAnalysis.deterministicSupport.ruleId)}):</strong><br/>
                  ${activeAnalysis.deterministicSupport.stageProgression.map((seg) => `${esc(seg.startTimestampFormatted)}: ${esc(seg.stage.replace(/_/g, " "))}`).join(" &rarr; ")}
                  ${activeAnalysis.deterministicSupport.hasOpeningHookPreview ? `<div style="margin-top:0.2rem"><em>${esc(activeAnalysis.deterministicSupport.note)}</em></div>` : ""}
                </div>
              ` : ""}
            </div>
          </div>

          <div class="card" style="background:var(--bg-warm-tint);padding:0.95rem">
            <div class="row-between" style="gap:0.75rem;flex-wrap:wrap">
              <div>
                <span class="eyebrow">Evidence-Backed Automatic Recipe</span>
                <h3 style="margin:0.15rem 0 0.25rem">Turn Confirmed Observations into a Family Recipe</h3>
                <p class="muted" style="margin:0;font-size:0.84rem">
                  Uses <strong>only</strong> user-confirmed (${esc(summary.verificationCounts.confirmed || 0)}) and corrected (${esc(summary.verificationCounts.corrected || 0)}) observations.
                  Rejected (${esc(summary.verificationCounts.rejected || 0)}) and unverified (${esc(summary.verificationCounts.unverified || 0)}) predictions stay excluded. Exact quantities are never invented.
                </p>
              </div>
              <button id="btn-generate-recipe-draft" class="btn btn-primary btn-sm" type="button">
                Generate Recipe Draft (${esc((summary.verificationCounts.confirmed || 0) + (summary.verificationCounts.corrected || 0))} verified)
              </button>
            </div>
            ${draftNoticeHtml ? `<div style="margin-top:0.65rem">${draftNoticeHtml}</div>` : ""}
          </div>

          <div class="stack">
            <div class="row-between">
              <h3 style="margin:0">Frame-Linked Evidence &amp; Verification (${observations.length})</h3>
              <div class="row" style="font-size:0.8rem">
                <span class="badge badge-green">✓ ${esc(summary.verificationCounts.confirmed || 0)} confirmed</span>
                <span class="badge badge-saffron">✎ ${esc(summary.verificationCounts.corrected || 0)} corrected</span>
                <span class="badge badge-danger">✕ ${esc(summary.verificationCounts.rejected || 0)} rejected</span>
              </div>
            </div>
            <div class="stack" style="gap:0.65rem">
              ${observations.map((obs) => `
                <div class="obs-row ${obs.verificationStatus === "rejected" ? "rejected" : ""}" data-obs-id="${esc(obs.observationId)}">
                  <button type="button" class="obs-thumb-btn" data-open-obs-frame="${esc(obs.frameId)}" aria-label="Open frame ${esc(obs.timestampFormatted)}">
                    ${obs.thumbnailUrl ? `<img src="${esc(obs.thumbnailUrl)}" alt="Frame ${esc(obs.timestampFormatted)}" loading="lazy" />` : ""}
                    <span class="obs-thumb-ts">${esc(obs.timestampFormatted || `${obs.timestampSec}s`)}</span>
                  </button>
                  <div class="stack" style="gap:0.35rem">
                    <div class="row-between">
                      <div class="row">
                        <span class="badge badge-saffron">${esc(obs.category)}</span>
                        <strong>${esc(obs.correctedLabel || obs.prediction || obs.label)}</strong>
                        ${obs.correctedLabel ? `<span class="muted" style="font-size:0.78rem;text-decoration:line-through">${esc(obs.label)}</span>` : ""}
                        ${obs.visibilityState && obs.visibilityState !== "clearly_visible" ? `<span class="badge badge-saffron">${esc(obs.visibilityState.replace(/_/g, " "))}</span>` : ""}
                        ${obs.temporalContextUsed && obs.category === "action" ? `<span class="badge badge-green">2-frame</span>` : ""}
                        <span class="badge" title="Heuristic model certainty (not calibrated probability)">${esc(formatCertainty(obs))}</span>
                        ${verificationBadge(obs.verificationStatus)}
                      </div>
                      <span class="mono muted" style="font-size:0.72rem">${esc(obs.detectionId || obs.observationId)} &middot; ${esc(obs.modelVersion || obs.modelId)}</span>
                    </div>
                    <p class="muted" style="margin:0;font-size:0.84rem">
                      ${esc(obs.visualEvidence || "No extra note")}
                      ${obs.approxQuantity ? ` &middot; <em>Approx: ${esc(obs.approxQuantity)}</em>` : ""}
                      ${obs.correctionNote ? ` &middot; <strong>Note:</strong> ${esc(obs.correctionNote)}` : ""}
                    </p>
                    <div class="row">
                      <button type="button" class="btn btn-green btn-sm" data-verify-obs="${esc(obs.observationId)}" data-verify-status="confirmed">Confirm</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-edit-obs="${esc(obs.observationId)}">Correct</button>
                      <button type="button" class="btn btn-danger btn-sm" data-verify-obs="${esc(obs.observationId)}" data-verify-status="rejected">Reject</button>
                    </div>
                    ${editingObsId === obs.observationId ? `
                      <form class="row" data-correct-form="${esc(obs.observationId)}" style="margin-top:0.25rem">
                        <input name="correctedLabel" value="${esc(obs.correctedLabel || obs.label)}" required minlength="2" placeholder="Correct label (e.g. Kashmiri red chili)" style="flex:1;min-width:160px" />
                        <input name="correctionNote" value="${esc(obs.correctionNote || "")}" placeholder="Optional note" style="flex:1;min-width:140px" />
                        <button type="submit" class="btn btn-primary btn-sm">Save Correction</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-cancel-edit>Cancel</button>
                      </form>
                    ` : ""}
                  </div>
                </div>
              `).join("")}
            </div>
          </div>
        ` : !job ? `
          <p class="muted" style="margin:0;font-size:0.88rem">
            Upload a cooking video and click <strong>Analyse Video</strong> to detect visible ingredients, utensils, actions, and cooking stages directly from extracted frames.
          </p>
        ` : ""}

        <div class="alert alert-info" style="font-size:0.82rem">
          <strong>Model Provenance &amp; Limitations:</strong>
          NVIDIA Nemotron 3 Nano Omni (~31.6B MoE, 21–62 GB VRAM) cannot load locally on 8 GB Mac M1 (adapter ready via <span class="mono">NEMOTRON_API_URL</span>).
          Local free inference uses <span class="mono">${esc(activeProvider?.modelId || "qwen3.5:2b")}</span> via Ollama.
          Speech ASR (<span class="mono">${esc(activeAnalysis?.speech?.engine || aiProvidersInfo?.speech?.engine || "whisper.cpp")}</span> — Marathi/Hindi/English):
          <strong>${esc(activeAnalysis?.speech?.status || (aiProvidersInfo?.speech?.available ? "ready" : "model_not_downloaded"))}</strong>.
        </div>
      </section>
    `;
  }

  function renderProcessingSection() {
    if (selectedKind !== "video") return "";

    if (store.isDemoMode()) {
      return `
        <section class="card stack">
          <div class="row-between">
            <h2>Video Frame Extraction &amp; History</h2>
            <span class="badge">Demo Mode</span>
          </div>
          <div class="alert alert-info">
            Frame extraction runs real FFmpeg / AVFoundation decoding on uploaded videos and never generates fake results.
            Switch to <strong>Local Backend</strong> (or <strong>AWS + local worker</strong>) in <a href="#/settings">Settings</a> to extract real timestamped frames.
          </div>
        </section>
      `;
    }

    const frames = activeJob?.frames || [];
    return `
      <section class="card stack" id="video-processing-panel">
        <div class="row-between">
          <div>
            <span class="eyebrow">Video Processing Engine (Frame Extraction)</span>
            <h2 style="margin:0.15rem 0 0">Extracted Video Frames</h2>
          </div>
          ${activeJob ? statusBadge(activeJob.status) : `<span class="badge">No job selected</span>`}
        </div>

        ${activeJob ? `
          <div class="row">
            <strong class="mono">${esc(activeJob.fileName || activeJob.mediaId)}</strong>
            <span class="badge badge-green">${esc(activeJob.extractedFrameCount ?? frames.length)} frames extracted</span>
            ${activeJob.duplicateFramesSkipped ? `<span class="badge">${esc(activeJob.duplicateFramesSkipped)} duplicates skipped</span>` : ""}
            ${activeJob.videoDurationSec ? `<span class="badge">Duration: ${esc(activeJob.videoDurationSec)}s</span>` : ""}
            ${activeJob.engine ? `<span class="badge badge-saffron">Engine: ${esc(activeJob.engine)}</span>` : ""}
          </div>

          ${activeJob.status === "queued" || activeJob.status === "processing" ? `
            <div class="alert alert-info">
              <strong>Processing Status: ${esc(activeJob.status)}</strong>
              ${activeJob.workerHint ? ` — ${esc(activeJob.workerHint)}` : " — Extracting timestamped frames and thumbnails..."}
              <div style="margin-top:0.5rem">
                <button id="btn-refresh-job" class="btn btn-secondary btn-sm" type="button">Refresh Status</button>
              </div>
            </div>
          ` : ""}

          ${activeJob.status === "failed" ? renderErrorBox(`${activeJob.errorCode || "EXTRACTION_FAILED"}: ${activeJob.errorMessage || "Video frame extraction failed."}`) : ""}

          ${frames.length > 0 ? `
            <div class="frame-grid">
              ${frames.map((fr, idx) => `
                <button type="button" class="frame-card" data-inspect-frame="${idx}" aria-label="Inspect frame at ${esc(fr.timestampFormatted || fr.timestampSec)}">
                  ${fr.thumbnailUrl
                    ? `<img class="frame-thumb" src="${esc(fr.thumbnailUrl)}" alt="Video frame at ${esc(fr.timestampFormatted || fr.timestampSec)}" loading="lazy" />`
                    : `<div class="frame-thumb"></div>`}
                  <div class="row-between" style="width:100%">
                    <strong class="mono" style="font-size:0.82rem">${esc(fr.timestampFormatted || `${fr.timestampSec}s`)}</strong>
                    <span class="muted" style="font-size:0.74rem">#${esc(fr.index || idx + 1)}</span>
                  </div>
                </button>
              `).join("")}
            </div>
          ` : activeJob.status === "completed" ? renderEmpty("No frames returned", "No frames were saved for this job.") : ""}
        ` : renderEmpty("No extracted frames yet", "Upload a cooking video above or click Extract Frames on any uploaded video below to generate timestamped frame previews.")}

        <div class="stack" style="margin-top:0.5rem">
          <div class="row-between">
            <h3>Processing History (${videoJobs.length})</h3>
          </div>
          ${videoJobs.length === 0
            ? `<p class="muted" style="margin:0;font-size:0.86rem">No video processing jobs recorded yet.</p>`
            : `
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr><th>Video</th><th>Status</th><th>Frames</th><th>Interval</th><th>Actions</th></tr>
                  </thead>
                  <tbody>
                    ${videoJobs.map((j) => `
                      <tr>
                        <td class="mono" style="word-break:break-all">${esc(j.fileName || j.mediaId)}</td>
                        <td>${statusBadge(j.status)}</td>
                        <td class="mono">${esc(j.extractedFrameCount ?? 0)}${j.duplicateFramesSkipped ? ` (${esc(j.duplicateFramesSkipped)} dupes skipped)` : ""}</td>
                        <td class="mono">${esc(j.intervalSec)}s</td>
                        <td>
                          <div class="row">
                            <button type="button" class="btn btn-secondary btn-sm" data-view-job="${esc(j.jobId)}">View</button>
                            <button type="button" class="btn btn-primary btn-sm" data-analyse-media="${esc(j.mediaId)}">Analyse Video</button>
                            <button type="button" class="btn btn-secondary btn-sm" data-reprocess-media="${esc(j.mediaId)}">Re-extract</button>
                          </div>
                        </td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              </div>
            `}
        </div>
      </section>
    `;
  }

  function draw(uploadMsg = "") {
    if (!isActive()) return;
    const isVideo = selectedKind === "video";
    const subnavActive = defaultKind === "video" || isVideo ? "video" : "media";

    container.innerHTML = `
      <section class="stack">
        <div>
          <span class="eyebrow">Cook Now</span>
          <h1>${isVideo ? "Upload Cooking Video" : "Cooking Photos &amp; Video Clips"}</h1>
        </div>
        ${renderCookNowSubnav(subnavActive)}
        <p class="muted" style="margin:0">
          Prepares signed upload URLs (S3 SigV4 for <span class="mono">andaazse7319</span> on AWS, or signed local storage in dev).
          ${isVideo ? "Videos: MP4, MOV, or WebM up to 25 MB (desktop &amp; mobile)." : "Images: JPEG/PNG/WebP up to 10 MB &middot; Videos: MP4/MOV/WebM up to 25 MB."}
        </p>

        ${isVideo ? `
          <div class="alert alert-info" role="note">
            <strong>Evidence-Backed Video Intelligence:</strong> Upload a cooking video to extract timestamped frames and run local AI Vision (<span class="mono">${esc(aiProvidersInfo?.activeVisionProvider?.modelId || "qwen3.5:2b")}</span>) for visible ingredients, utensils, actions, and cooking stages. Every prediction is linked to its frame and can be confirmed, corrected, or rejected.
          </div>
        ` : ""}

        ${errorMsg ? renderErrorBox(errorMsg) : ""}
        <div id="media-upload-status" aria-live="polite">${uploadMsg}</div>

        <form id="media-upload-form" class="card card-warm form-grid">
          <div class="field">
            <label for="m-kind">Media Kind</label>
            <select id="m-kind" name="kind">
              <option value="video" ${isVideo ? "selected" : ""}>Video (Cooking Video / Gesture Clip)</option>
              <option value="image" ${!isVideo ? "selected" : ""}>Image (Evidence Frame / Recipe Cover / Rescue Photo)</option>
            </select>
          </div>
          <div class="field">
            <label for="m-purpose">Purpose</label>
            <select id="m-purpose" name="purpose">
              ${isVideo ? `
                <option value="cooking_video">Cooking Video (Video)</option>
                <option value="gesture_clip">Gesture Clip (Video)</option>
              ` : `
                <option value="evidence_frame">Evidence Frame (Image)</option>
                <option value="recipe_cover">Recipe Cover (Image)</option>
                <option value="rescue_photo">Rescue Photo (Image)</option>
              `}
            </select>
          </div>
          <div class="field">
            <label for="m-session">Attach to Cooking Session (optional)</label>
            <select id="m-session" name="sessionId">
              <option value="">None</option>
              ${sessions.map((s) => `<option value="${esc(s.sessionId)}" ${isVideo && s.sessionId === defaultSessionId ? "selected" : ""}>${esc(s.title)}</option>`).join("")}
            </select>
          </div>
          ${isVideo ? `
            <div class="field">
              <label for="m-interval">Frame Extraction Interval</label>
              <select id="m-interval" name="intervalSec">
                <option value="3" ${frameIntervalSec === 3 ? "selected" : ""}>Every 3 seconds</option>
                <option value="5" ${frameIntervalSec === 5 ? "selected" : ""}>Every 5 seconds (Recommended)</option>
                <option value="10" ${frameIntervalSec === 10 ? "selected" : ""}>Every 10 seconds</option>
              </select>
            </div>
          ` : ""}
          <div class="field ${isVideo ? "full" : ""}">
            <label for="m-file">${isVideo ? "Select Cooking Video (Desktop / Mobile) *" : "Choose File *"}</label>
            <input
              id="m-file"
              name="file"
              type="file"
              accept="${isVideo ? "video/mp4,video/quicktime,video/webm,video/*" : "image/jpeg,image/png,image/webp"}"
              required
            />
            <span class="field-hint">${isVideo ? "MP4, MOV (iPhone/Android), or WebM · Max 25 MB" : "JPEG, PNG, or WebP · Max 10 MB"}</span>
          </div>

          <div id="selected-file-summary" class="field full" hidden></div>

          <div id="upload-progress-box" class="field full" hidden aria-live="polite">
            <div class="row-between">
              <strong id="upload-progress-label">Preparing signed upload URL...</strong>
              <span id="upload-progress-pct" class="mono">0%</span>
            </div>
            <div class="meter-track">
              <div id="upload-progress-bar" class="meter-fill" style="width:0%"></div>
            </div>
          </div>

          <div class="field full">
            <button id="media-upload-submit" class="btn btn-primary" type="submit">
              ${isVideo ? "Upload Cooking Video" : "Prepare Signed URL & Upload"}
            </button>
          </div>
        </form>

        ${renderAiVisionSection()}
        ${renderProcessingSection()}

        ${inspectedMedia ? `
          <article class="card card-flagship stack">
            <div class="row-between">
              <h3>Media Metadata &amp; Signed Download</h3>
              <span class="badge badge-green">${esc(inspectedMedia.status)}</span>
            </div>
            <p class="mono" style="margin:0;word-break:break-all">Bucket: ${esc(inspectedMedia.s3Bucket || "local")} &middot; Key: ${esc(inspectedMedia.s3Key || inspectedMedia.mediaId)}</p>
            ${inspectedMedia.download?.url ? `<div class="row"><a href="${esc(inspectedMedia.download.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-green btn-sm">Open Signed Download URL &rarr;</a><span class="field-hint">Expires: ${esc(inspectedMedia.download.expiresAt || "")}</span></div>` : ""}
          </article>
        ` : ""}

        <section class="stack">
          <h2>Uploaded Media (${mediaItems.length})</h2>
          ${mediaItems.length === 0
            ? renderEmpty("No media uploaded yet", "Upload a cooking video or a photo of your tadka to attach to your cooking session.")
            : `
              <div class="grid-3">
                ${mediaItems.map((m) => `
                  <article class="card stack">
                    <div class="row-between">
                      <span class="badge badge-saffron">${esc(m.kind)}</span>
                      ${statusBadge(m.status)}
                    </div>
                    <strong class="mono" style="word-break:break-all">${esc(m.fileName || m.mediaId)}</strong>
                    <p class="muted" style="font-size:0.82rem">
                      ${esc(m.mimeType)} &middot; ${esc(formatFileSize(m.sizeBytes || 0))} &middot; ${esc(m.purpose)}
                    </p>
                    <div class="row">
                      ${m.kind === "video" && m.status === "uploaded" && !store.isDemoMode() ? `
                        <button class="btn btn-primary btn-sm" data-analyse-media="${esc(m.mediaId)}" type="button">Analyse Video</button>
                        <button class="btn btn-secondary btn-sm" data-extract-media="${esc(m.mediaId)}" type="button">Extract Frames</button>
                      ` : ""}
                      <button class="btn btn-secondary btn-sm" data-inspect-media="${esc(m.mediaId)}" type="button">Inspect / Download</button>
                      <button class="btn btn-danger btn-sm" data-del-media="${esc(m.mediaId)}" type="button">Delete</button>
                    </div>
                  </article>
                `).join("")}
              </div>
            `}
        </section>
      </section>
    `;

    container.querySelector("#m-kind")?.addEventListener("change", (e) => {
      selectedKind = e.target.value;
      draw(uploadMsg);
    });

    container.querySelector("#m-interval")?.addEventListener("change", (e) => {
      frameIntervalSec = Number(e.target.value) || 5;
    });

    container.querySelector("#ai-frame-limit")?.addEventListener("change", (e) => {
      aiFrameLimit = Number(e.target.value) || 6;
    });

    const targetMediaId = activeAnalysis?.mediaId || activeJob?.mediaId || mediaItems.find((m) => m.kind === "video" && m.status === "uploaded")?.mediaId || null;

    container.querySelector("#btn-analyse-video")?.addEventListener("click", () => {
      if (targetMediaId) triggerAiAnalysis(targetMediaId, { force: false, uploadMsg });
    });
    container.querySelector("#btn-reanalyse-video")?.addEventListener("click", () => {
      if (targetMediaId) triggerAiAnalysis(targetMediaId, { force: true, uploadMsg });
    });
    container.querySelector("#btn-refresh-ai")?.addEventListener("click", async () => {
      if (!targetMediaId) return;
      await loadAnalysisForMedia(targetMediaId);
      draw(uploadMsg);
    });

    container.querySelectorAll("[data-analyse-media]").forEach((btn) => {
      btn.addEventListener("click", () => triggerAiAnalysis(btn.dataset.analyseMedia, { force: false, uploadMsg }));
    });

    container.querySelectorAll("[data-open-obs-frame]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fid = btn.dataset.openObsFrame;
        const fromJob = activeJob?.frames?.find((f) => f.frameId === fid);
        const fromObs = activeAnalysis?.observations?.find((o) => o.frameId === fid);
        const frameObj = fromJob || (fromObs ? {
          frameId: fromObs.frameId,
          videoId: fromObs.videoId,
          timestampSec: fromObs.timestampSec,
          timestampMs: fromObs.timestampMs,
          timestampFormatted: fromObs.timestampFormatted,
          frameImageUrl: fromObs.frameImageUrl || fromObs.thumbnailUrl,
          processingStatus: "extracted",
          evidenceSource: "video_frame_extractor",
          aiVisionApplied: true,
          aiAnalysis: { modelId: fromObs.modelId },
          createdAt: fromObs.createdAt
        } : null);
        if (frameObj) openFrameInspectDialog(frameObj);
      });
    });

    container.querySelectorAll("[data-verify-obs]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const obsId = btn.dataset.verifyObs;
        const status = btn.dataset.verifyStatus;
        if (!targetMediaId) return;
        try {
          await api.verifyObservation(targetMediaId, obsId, { verificationStatus: status });
          editingObsId = null;
          draftNoticeHtml = "";
          await loadAnalysisForMedia(targetMediaId);
          showToast(`Observation marked ${status}.`, "success");
          draw(uploadMsg);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelector("#btn-generate-recipe-draft")?.addEventListener("click", async () => {
      if (!targetMediaId || store.isDemoMode()) return;
      try {
        const draft = await api.generateRecipeDraft(targetMediaId, {});
        if (!isActive()) return;
        const trustedTotal = (draft.provenanceBreakdown?.humanVerification?.confirmedCount || 0) +
          (draft.provenanceBreakdown?.humanVerification?.correctedCount || 0);
        if (trustedTotal === 0) {
          const blocking = (draft.missingInformation || []).find((m) => m.severity === "blocking")?.message
            || "Confirm or correct at least one detected observation below before generating a recipe draft.";
          draftNoticeHtml = `<div class="alert alert-warn">
            <strong>Insufficient Verified Evidence:</strong> ${esc(blocking)}
            <div style="margin-top:0.4rem"><a href="#/recipes/new" class="btn btn-secondary btn-sm">Create Recipe Manually Instead</a></div>
          </div>`;
          showToast("Confirm or correct observations first.", "info");
          draw(uploadMsg);
          return;
        }
        draftNoticeHtml = "";
        store.setPendingRecipeDraft(draft);
        showToast(`Recipe draft ready (${draft.ingredients.length} confirmed ingredient(s), ${draft.stages.length} stage(s))!`, "success");
        navigate?.("#/recipes/new");
      } catch (err) {
        if (!isActive()) return;
        draftNoticeHtml = renderErrorBox(`Could not generate recipe draft: ${err.message}`);
        showToast(err.message, "error");
        draw(uploadMsg);
      }
    });

    container.querySelectorAll("[data-edit-obs]").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingObsId = btn.dataset.editObs;
        draw(uploadMsg);
      });
    });

    container.querySelectorAll("[data-cancel-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingObsId = null;
        draw(uploadMsg);
      });
    });

    container.querySelectorAll("[data-correct-form]").forEach((form) => {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const obsId = form.dataset.correctForm;
        const fd = new FormData(form);
        const correctedLabel = String(fd.get("correctedLabel") || "").trim();
        const correctionNote = String(fd.get("correctionNote") || "").trim();
        if (!targetMediaId || correctedLabel.length < 2) {
          showToast("Enter a corrected label (2+ characters).", "error");
          return;
        }
        try {
          await api.verifyObservation(targetMediaId, obsId, {
            verificationStatus: "corrected",
            correctedLabel,
            ...(correctionNote ? { correctionNote } : {})
          });
          editingObsId = null;
          await loadAnalysisForMedia(targetMediaId);
          showToast(`Corrected to "${correctedLabel}".`, "success");
          draw(uploadMsg);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelector("#btn-refresh-job")?.addEventListener("click", async () => {
      if (!activeJob) return;
      try {
        activeJob = await api.getVideoJob(activeJob.jobId);
        const jRes = await api.listVideoJobs({ limit: 20 }).catch(() => ({ items: videoJobs }));
        videoJobs = jRes.items || videoJobs;
        draw(uploadMsg);
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelectorAll("[data-inspect-frame]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.inspectFrame);
        const frame = activeJob?.frames?.[idx];
        if (frame) openFrameInspectDialog(frame);
      });
    });

    container.querySelectorAll("[data-view-job]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          activeJob = await api.getVideoJob(btn.dataset.viewJob);
          await loadAnalysisForMedia(activeJob.mediaId);
          draw(uploadMsg);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelectorAll("[data-extract-media]").forEach((btn) => {
      btn.addEventListener("click", () => triggerVideoExtraction(btn.dataset.extractMedia, { force: false, uploadMsg }));
    });

    container.querySelectorAll("[data-reprocess-media]").forEach((btn) => {
      btn.addEventListener("click", () => triggerVideoExtraction(btn.dataset.reprocessMedia, { force: true, uploadMsg }));
    });

    const fileInput = container.querySelector("#m-file");
    const summaryEl = container.querySelector("#selected-file-summary");
    const statusEl = container.querySelector("#media-upload-status");
    const progressBox = container.querySelector("#upload-progress-box");
    const progressLabel = container.querySelector("#upload-progress-label");
    const progressPct = container.querySelector("#upload-progress-pct");
    const progressBar = container.querySelector("#upload-progress-bar");
    const submitBtn = container.querySelector("#media-upload-submit");

    function setProgress(label, pct, done = false) {
      if (!progressBox) return;
      progressBox.hidden = false;
      if (progressLabel) progressLabel.textContent = label;
      if (progressPct) progressPct.textContent = `${pct}%`;
      if (progressBar) {
        progressBar.style.width = `${pct}%`;
        progressBar.classList.toggle("green", done);
      }
    }

    fileInput?.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (!summaryEl) return;
      if (!file) {
        summaryEl.hidden = true;
        summaryEl.innerHTML = "";
        return;
      }
      const mime = resolveMediaMimeType(file);
      const err = validateSelectedMediaFile(file, selectedKind);
      summaryEl.hidden = false;
      summaryEl.innerHTML = `
        <div class="alert ${err ? "alert-error" : "alert-info"}">
          <div class="row-between">
            <strong class="mono" style="word-break:break-all">${esc(file.name)}</strong>
            <span class="badge">${esc(formatFileSize(file.size))}</span>
          </div>
          <div class="field-hint" style="color:inherit;margin-top:0.25rem">
            Type: ${esc(mime || "unknown")}${err ? ` &middot; ${esc(err)}` : " &middot; Ready to upload"}
          </div>
        </div>
      `;
    });

    container.querySelectorAll("[data-inspect-media]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.inspectMedia;
        if (store.isDemoMode()) {
          inspectedMedia = mediaItems.find((m) => m.mediaId === id) || null;
          draw(uploadMsg);
          return;
        }
        try {
          inspectedMedia = await api.getMedia(id);
          draw(uploadMsg);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelector("#media-upload-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const kind = String(fd.get("kind") || selectedKind);
      const purpose = String(fd.get("purpose") || (kind === "video" ? "cooking_video" : "evidence_frame"));
      const sessionId = String(fd.get("sessionId") || "") || undefined;
      if (fd.get("intervalSec")) frameIntervalSec = Number(fd.get("intervalSec")) || 5;
      const file = fileInput?.files?.[0];

      const validationErr = validateSelectedMediaFile(file, kind);
      if (validationErr) {
        if (statusEl) statusEl.innerHTML = renderErrorBox(validationErr);
        return;
      }

      if (store.isDemoMode()) {
        if (statusEl) {
          statusEl.innerHTML = `<div class="alert alert-warn"><strong>Demo Mode — No Upload Performed:</strong> Selected <strong>${esc(file.name)}</strong> (${esc(formatFileSize(file.size))}). Switch to Local Backend or AWS API in <a href="#/settings">Settings</a> to perform a real upload.</div>`;
        }
        showToast("Demo Mode does not upload files to storage.", "info");
        return;
      }

      const mimeType = resolveMediaMimeType(file);
      if (submitBtn) submitBtn.disabled = true;
      if (statusEl) statusEl.innerHTML = "";

      try {
        setProgress("1/3 Preparing signed upload URL...", 15);
        const prepBody = { mimeType, sizeBytes: file.size, fileName: file.name, purpose, ...(sessionId ? { sessionId } : {}) };
        const prep = kind === "video" ? await api.prepareVideo(prepBody) : await api.prepareImage(prepBody);

        const targetLabel = prep.upload.storageProvider === "s3" ? "AWS S3 (andaazse7319)" : "Local signed storage";
        setProgress(`2/3 Uploading ${file.name} to ${targetLabel}...`, 25);
        const putRes = await api.uploadBinaryToSignedUrl(prep.upload, file, mimeType, {
          onProgress: ({ percent }) => {
            const scaled = Math.max(25, Math.min(92, Math.round(25 + percent * 0.67)));
            setProgress(`2/3 Uploading ${file.name} to ${targetLabel}...`, scaled);
          }
        });

        setProgress("3/3 Confirming upload metadata...", 95);
        await api.confirmMedia(prep.media.mediaId, { ...(putRes.etag ? { etag: putRes.etag } : {}) });
        setProgress("Upload confirmed!", 100, true);

        showToast(`${kind === "video" ? "Cooking video" : "Media"} uploaded & confirmed!`, "success");
        if (!isActive()) return;
        await load();
        if (!isActive()) return;
        const successBanner = `<div class="alert alert-success">
          <strong>Upload succeeded:</strong> ${esc(file.name)} (${esc(formatFileSize(file.size))}) stored via <strong>${esc(targetLabel)}</strong>.
          ${kind === "video" ? "<br/><span>Frames extracted automatically — click <strong>Analyse Video</strong> below to detect ingredients, utensils, and stages.</span>" : ""}
        </div>`;

        if (kind === "video") {
          await triggerVideoExtraction(prep.media.mediaId, { force: false, uploadMsg: successBanner });
        } else {
          draw(successBanner);
        }
      } catch (err) {
        if (!isActive()) return;
        if (progressBox) progressBox.hidden = true;
        if (submitBtn) submitBtn.disabled = false;
        if (statusEl) statusEl.innerHTML = renderErrorBox(`Upload failed: ${err.message}`);
        showToast("Upload failed.", "error");
      }
    });

    container.querySelectorAll("[data-del-media]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.delMedia;
        if (store.isDemoMode()) {
          store.getState().demo.media = store.getState().demo.media.filter((m) => m.mediaId !== id);
          await load();
          draw();
          return;
        }
        try {
          await api.deleteMedia(id);
          showToast("Media deleted.", "info");
          await load();
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  draw();
  return cleanup;
}
