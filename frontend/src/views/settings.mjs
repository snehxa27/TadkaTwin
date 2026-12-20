import { esc, fmtDuration, renderErrorBox, showToast, statusBadge } from "../ui/dom.mjs";
import { iconSvg } from "../ui/icons.mjs";

export function classifyHealthResponse(res) {
  if (res && res.status === "ok" && res.infrastructure?.dynamoTable) {
    return { kind: "full" };
  }
  if (res && (res.success === true || typeof res.message === "string")) {
    return {
      kind: "stub",
      message:
        `Endpoint responded (${res.message || "200 OK"}), but it is still running the starter Lambda stub — ` +
        `the full Andaaz Se API routes, DynamoDB/S3 integration, and API Gateway CORS preflight are not deployed yet. ` +
        `Use Local Backend (npm start) for full features until AWS deployment is approved.`
    };
  }
  return { kind: "unknown", message: "Unexpected /health response format." };
}

export async function renderSettingsView({ container, store, api, navigate }) {
  let healthResult = store.getState().backendHealth;
  let healthWarning = "";
  let healthError = "";

  // Load only real saved account data for the Personal Cooking Identity overview (never invent statistics).
  let savedRecipes = [];
  let cookingHistory = [];
  let referencePatterns = [];
  let twinSummary = null;

  if (store.isDemoMode()) {
    const demo = store.getState().demo;
    savedRecipes = demo.recipes || [];
    cookingHistory = demo.sessions || [];
    referencePatterns = demo.referencePatterns || [];
    twinSummary = {
      archetype: demo.cookingDna?.archetype || null,
      readiness: "calibrated",
      completedSessions: demo.cookingDna?.stats?.completedSessions ?? 0,
      publishedReferencePatterns: referencePatterns.length
    };
  } else if (store.isAuthenticated()) {
    const [rRes, sRes, pRes, tRes] = await Promise.all([
      api.listRecipes({ scope: "mine", limit: 6 }).catch(() => ({ items: [] })),
      api.listSessions({ limit: 6 }).catch(() => ({ items: [] })),
      api.listReferencePatterns({ limit: 6 }).catch(() => ({ items: [] })),
      api.getTwinSummary().catch(() => null)
    ]);
    savedRecipes = rRes.items || [];
    cookingHistory = sRes.items || [];
    referencePatterns = pRes.items || [];
    twinSummary = tRes;
  }

  function draw() {
    const state = store.getState();
    const cfg = state.backendConfig;
    const user = store.getActiveUser();
    const favCount = (store.getFavoriteRecipeIds?.() || []).length;
    const initials = String(user?.name || "C")
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || "")
      .join("") || "C";

    container.innerHTML = `
      <section class="stack" id="profile-identity-view" style="max-width:960px;margin:0 auto">
        <div>
          <span class="eyebrow">Profile &amp; Settings</span>
          <h1>Personal Cooking Identity</h1>
        </div>

        ${user ? `
          <article class="profile-banner" id="profile-hero-card">
            <div class="row" style="gap:1rem">
              <div class="profile-hero-avatar" aria-hidden="true">${esc(initials)}</div>
              <div class="stack" style="gap:0.2rem">
                <h2 style="margin:0">${esc(user.name)}</h2>
                <p class="muted" style="margin:0">
                  ${esc(user.kitchenRegion || "Family Kitchen")}
                  ${user.handSize ? ` &middot; Hand calibration: ${esc(user.handSize)}` : ""}
                  ${user.email ? ` &middot; ${esc(user.email)}` : ""}
                </p>
                <div class="row" style="margin-top:0.25rem">
                  ${twinSummary?.archetype ? `<span class="badge badge-terracotta">${esc(twinSummary.archetype)}</span>` : ""}
                  <span class="badge">${esc(savedRecipes.length)} saved recipe(s)</span>
                  <span class="badge">${esc(cookingHistory.length)} session(s)</span>
                  <span class="badge badge-green">${esc(referencePatterns.length)} reference pattern(s)</span>
                  ${favCount > 0 ? `<span class="badge badge-saffron">${iconSvg("heartFilled", 12)} ${esc(favCount)} favorite(s)</span>` : ""}
                </div>
              </div>
            </div>
            <div class="row">
              <a href="#/twin" class="btn btn-primary btn-sm">${iconSvg("twin", 15)} Cooking Twin</a>
              <a href="#/cooking-dna" class="btn btn-secondary btn-sm">Cooking DNA</a>
            </div>
          </article>

          <div class="grid-3" id="profile-collections-overview">
            <article class="card stack">
              <div class="row-between">
                <h3 style="margin:0">Saved Recipes</h3>
                <a href="#/recipes" class="field-hint">View all &rarr;</a>
              </div>
              ${savedRecipes.length === 0
                ? `<p class="muted" style="margin:0;font-size:0.86rem">No saved recipes yet. <a href="#/recipes/new">Create your first recipe</a>.</p>`
                : `<ul class="twin-list">${savedRecipes.slice(0, 4).map((r) => `<li><a href="#/recipes/${esc(r.recipeId)}">${esc(r.title)}</a></li>`).join("")}</ul>`}
            </article>

            <article class="card stack">
              <div class="row-between">
                <h3 style="margin:0">Cooking History</h3>
                <a href="#/sessions" class="field-hint">Cook Now &rarr;</a>
              </div>
              ${cookingHistory.length === 0
                ? `<p class="muted" style="margin:0;font-size:0.86rem">No sessions logged yet. <a href="#/sessions">Start a cooking session</a>.</p>`
                : `<div class="stack" style="gap:0.45rem">
                    ${cookingHistory.slice(0, 4).map((s) => `
                      <div class="row-between" style="font-size:0.85rem">
                        <a href="#/sessions/${esc(s.sessionId)}">${esc(s.title)}</a>
                        ${statusBadge(s.status)}
                      </div>
                    `).join("")}
                  </div>`}
            </article>

            <article class="card stack">
              <div class="row-between">
                <h3 style="margin:0">Family References</h3>
                <a href="#/twin" class="field-hint">Cooking Twin &rarr;</a>
              </div>
              ${referencePatterns.length === 0
                ? `<p class="muted" style="margin:0;font-size:0.86rem">No reference patterns saved yet. Complete a cook and save it in <a href="#/twin">Cooking Twin</a>.</p>`
                : `<div class="stack" style="gap:0.45rem">
                    ${referencePatterns.slice(0, 4).map((p) => `
                      <div style="font-size:0.85rem">
                        <strong>${esc(p.title)}</strong>
                        <div class="field-hint">${esc(p.cookLabel)} &middot; ${fmtDuration(p.totalReferenceDurationSec)}</div>
                      </div>
                    `).join("")}
                  </div>`}
            </article>
          </div>
        ` : `
          <div class="alert alert-info">
            Not signed in yet. <a href="#/auth">Sign in or register</a> to view your saved recipes, cooking history, and Personal Cooking Twin identity.
          </div>
        `}

        ${user ? `
          <form id="profile-settings-form" class="card stack">
            <h3>Edit Cook Profile</h3>
            <div class="form-grid">
              <div class="field"><label>Name</label><input name="name" value="${esc(user.name || "")}" required minlength="2" /></div>
              <div class="field"><label>Email</label><input value="${esc(user.email || "")}" disabled /></div>
              <div class="field"><label>Kitchen Region</label><input name="kitchenRegion" value="${esc(user.kitchenRegion || "")}" /></div>
              <div class="field">
                <label>Hand Size</label>
                <select name="handSize">
                  <option value="small" ${user.handSize === "small" ? "selected" : ""}>Small (0.85x)</option>
                  <option value="medium" ${!user.handSize || user.handSize === "medium" ? "selected" : ""}>Medium (1.00x)</option>
                  <option value="large" ${user.handSize === "large" ? "selected" : ""}>Large (1.18x)</option>
                </select>
              </div>
            </div>
            <div class="row-between">
              <button class="btn btn-primary btn-sm" type="submit">Save Profile</button>
              <button id="btn-logout" class="btn btn-danger btn-sm" type="button">Sign Out</button>
            </div>
          </form>
        ` : ""}

        <form id="backend-env-form" class="card card-warm stack">
          <div class="row-between">
            <h3>Backend Environment Switcher</h3>
            <button id="btn-test-health" class="btn btn-secondary btn-sm" type="button">Test Live /health</button>
          </div>
          <p class="muted" style="margin:0">Switch seamlessly between your local Node server, deployed AWS API Gateway (<span class="mono">andaaz-se-http-api</span>), or Sample Kitchen Mode. No secrets are stored here.</p>

          <div class="form-grid">
            <div class="field full">
              <label for="env-mode">Active Mode</label>
              <select id="env-mode" name="mode">
                <option value="local" ${cfg.mode === "local" ? "selected" : ""}>Local Backend (npm start)</option>
                <option value="aws" ${cfg.mode === "aws" ? "selected" : ""}>AWS API Gateway (andaaz-se-http-api)</option>
                <option value="demo" ${cfg.mode === "demo" ? "selected" : ""}>Sample Kitchen Mode (Local Sample Data — No Backend)</option>
              </select>
            </div>
            <div class="field">
              <label for="env-local">Local API Base URL</label>
              <input id="env-local" name="localBaseUrl" value="${esc(cfg.localBaseUrl)}" placeholder="http://127.0.0.1:3000" />
            </div>
            <div class="field">
              <label for="env-aws">AWS API Gateway Invoke URL</label>
              <input id="env-aws" name="awsBaseUrl" value="${esc(cfg.awsBaseUrl)}" placeholder="https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com" />
            </div>
          </div>

          <div class="row">
            <button class="btn btn-primary btn-sm" type="submit">Save Backend Configuration</button>
          </div>

          ${healthError ? renderErrorBox(healthError) : ""}
          ${healthWarning ? `<div class="alert alert-warn" role="status"><strong>AWS Starter Stub Only:</strong> ${esc(healthWarning)}</div>` : ""}
          ${healthResult ? `
            <div class="alert alert-success">
              <strong>Connected!</strong> Backend: <span class="mono">${esc(healthResult.storageBackend)}</span> &middot;
              Table: <span class="mono">${esc(healthResult.infrastructure?.dynamoTable)}</span>
              (<span class="mono">${esc(healthResult.infrastructure?.keySchema?.partitionKey)}/${esc(healthResult.infrastructure?.keySchema?.sortKey)}</span>) &middot;
              S3: <span class="mono">${esc(healthResult.infrastructure?.s3Bucket)}</span>
            </div>
          ` : ""}
        </form>
      </section>
    `;

    function syncFormToStore() {
      const form = container.querySelector("#backend-env-form");
      if (!form) return;
      const fd = new FormData(form);
      store.setBackendConfig({
        mode: String(fd.get("mode")),
        localBaseUrl: String(fd.get("localBaseUrl") || "").trim(),
        awsBaseUrl: String(fd.get("awsBaseUrl") || "").trim()
      });
    }

    container.querySelector("#backend-env-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      syncFormToStore();
      healthResult = null;
      healthWarning = "";
      healthError = "";
      showToast("Backend configuration saved!", "success");
      draw();
    });

    container.querySelector("#btn-test-health")?.addEventListener("click", async () => {
      syncFormToStore();
      healthError = "";
      healthWarning = "";
      if (store.isDemoMode()) {
        healthResult = null;
        healthError = "Currently in Sample Kitchen Mode. Select Local Backend or AWS API Gateway above to test a live server.";
        draw();
        return;
      }
      try {
        const res = await api.getHealth();
        const check = classifyHealthResponse(res);
        if (check.kind === "full") {
          healthResult = res;
          store.setBackendHealth(res);
          showToast("Full backend /health verified!", "success");
        } else if (check.kind === "stub") {
          healthResult = null;
          store.setBackendHealth(null);
          healthWarning = check.message;
          showToast("AWS URL is reachable, but still running starter stub.", "info");
        } else {
          healthResult = null;
          store.setBackendHealth(null);
          healthError = check.message;
        }
      } catch (err) {
        healthResult = null;
        store.setBackendHealth(null);
        healthError = err.message;
      }
      draw();
    });

    container.querySelector("#profile-settings-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const patch = {
        name: String(fd.get("name") || "").trim(),
        kitchenRegion: String(fd.get("kitchenRegion") || "").trim(),
        handSize: String(fd.get("handSize") || "medium")
      };
      if (store.isDemoMode()) {
        store.updateUser(patch);
        showToast("Profile updated!", "success");
        draw();
        return;
      }
      try {
        const updated = await api.updateMe(patch);
        store.updateUser(updated);
        showToast("Cook profile saved!", "success");
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#btn-logout")?.addEventListener("click", () => {
      store.logout();
      showToast("Signed out.", "info");
      navigate("#/");
    });
  }

  draw();
}
