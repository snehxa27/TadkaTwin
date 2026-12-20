// XSS-safe HTML escaping and shared UI rendering helpers.
const ESC_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
};

export function esc(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

export function fmtDuration(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return "—";
  const s = Math.max(0, Math.round(Number(sec)));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins === 0) return `${rem}s`;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export function provenanceBadge(cls) {
  if (cls === "observed_fact") return `<span class="badge badge-green">Observed Fact</span>`;
  if (cls === "model_prediction") return `<span class="badge badge-terracotta">Rule / Model Prediction</span>`;
  return `<span class="badge badge-saffron">User Entered</span>`;
}

export function statusBadge(status) {
  const map = {
    active: "badge-saffron",
    in_progress: "badge-saffron",
    completed: "badge-green",
    uploaded: "badge-green",
    paused: "badge",
    pending: "badge",
    rescued: "badge-terracotta",
    abandoned: "badge-danger",
    skipped: "badge"
  };
  return `<span class="badge ${map[status] || "badge"}">${esc(status || "unknown")}</span>`;
}

export function heatBadge(heat) {
  const cls = heat === "high" || heat === "medium_high"
    ? "badge-danger"
    : heat === "sim" || heat === "low"
      ? "badge-green"
      : "badge-saffron";
  return `<span class="badge ${cls}">Heat: ${esc(heat || "medium")}</span>`;
}

export function renderErrorBox(message, retryHint = "") {
  return `
    <div class="alert alert-error" role="alert">
      <strong>Could not complete request:</strong> ${esc(message)}
      ${retryHint ? `<div class="field-hint" style="margin-top:0.35rem;color:inherit">${esc(retryHint)}</div>` : ""}
    </div>
  `;
}

export function renderLoading(label = "Warming up your kitchen...") {
  return `
    <div class="stack" aria-busy="true" aria-label="${esc(label)}">
      <p class="muted">${esc(label)}</p>
      <div class="grid-3">
        <div class="skeleton"></div>
        <div class="skeleton"></div>
        <div class="skeleton"></div>
      </div>
    </div>
  `;
}

export function renderEmpty(title, body, ctaHtml = "") {
  return `
    <div class="empty-state">
      <h3>${esc(title)}</h3>
      <p class="muted" style="max-width:48ch;margin:0.35rem auto 1rem">${esc(body)}</p>
      ${ctaHtml}
    </div>
  `;
}

export function showToast(message, variant = "info") {
  const region = globalThis.document?.getElementById("toast-region");
  if (!region) return;
  while (region.children.length >= 2) region.firstElementChild?.remove();
  const el = document.createElement("div");
  el.className = `toast ${variant}`;
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

// Consistent section sub-navigation bars for the 3 grouped hubs (Cook Now, Cooking Twin, Kitchen Help).
export function renderCookNowSubnav(active, sessionId = null) {
  return `
    <nav class="section-subnav" aria-label="Cook Now sections">
      <a href="#/sessions" class="${active === "sessions" ? "active" : ""}">Sessions</a>
      ${sessionId ? `
        <a href="#/sessions/${esc(sessionId)}" class="${active === "workspace" ? "active" : ""}">Workspace</a>
        <a href="#/sessions/${esc(sessionId)}/stages" class="${active === "stages" ? "active" : ""}">Stage Tracker</a>
        <a href="#/sessions/${esc(sessionId)}/timeline" class="${active === "timeline" ? "active" : ""}">Evidence Timeline</a>
      ` : ""}
      <a href="#/media/video" class="${active === "video" ? "active" : ""}">Upload Cooking Video</a>
      <a href="#/media" class="${active === "media" ? "active" : ""}">Media Uploads</a>
    </nav>
  `;
}

export function renderCookingTwinSubnav(active) {
  return `
    <nav class="section-subnav" aria-label="Cooking Twin sections">
      <a href="#/twin" class="${active === "twin" ? "active" : ""}">Personal Cooking Twin</a>
      <a href="#/cooking-dna" class="${active === "dna" ? "active" : ""}">Cooking DNA</a>
      <a href="#/gestures" class="${active === "gestures" ? "active" : ""}">Gesture-to-Quantity</a>
    </nav>
  `;
}

export function renderKitchenHelpSubnav(active) {
  return `
    <nav class="section-subnav" aria-label="Kitchen Help sections">
      <a href="#/rescue" class="${active === "rescue" ? "active" : ""}">Recipe Rescue</a>
      <a href="#/dadi-dictionary" class="${active === "dadi" ? "active" : ""}">Dadi Dictionary</a>
    </nav>
  `;
}
