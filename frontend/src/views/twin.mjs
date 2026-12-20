import {
  esc,
  fmtDuration,
  heatBadge,
  provenanceBadge,
  renderCookingTwinSubnav,
  renderEmpty,
  renderErrorBox,
  renderLoading,
  showToast,
  statusBadge
} from "../ui/dom.mjs";
import { renderDishVisual } from "../ui/artwork.mjs";
import { iconSvg } from "../ui/icons.mjs";
import { createJudgeDemoScenario } from "../state/judgeDemoData.mjs";

const LAST_COMPARE_KEY = "andaazse.twinLastCompare.v1";

const STAGE_NAV_LABELS = [
  "1. Prep & Soak",
  "2. Fodni & Peanuts",
  "3. Onions & Spice",
  "4. Fold & Steam",
  "5. Finish & Serve"
];

function loadLastCompare() {
  try {
    const raw = globalThis.window?.localStorage?.getItem(LAST_COMPARE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveLastCompare(sessionId, referencePatternId) {
  try {
    globalThis.window?.localStorage?.setItem(
      LAST_COMPARE_KEY,
      JSON.stringify({ sessionId, referencePatternId })
    );
  } catch { /* ignore */ }
}

function observationEvidenceBadge(status) {
  if (status === "confirmed") return `<span class="badge badge-green">Confirmed</span>`;
  if (status === "uncertain") return `<span class="badge badge-saffron">Uncertain</span>`;
  return `<span class="badge">Not in Video</span>`;
}

function cookHeatBadge(label) {
  const lower = String(label || "").toLowerCase();
  if (lower.includes("high")) return `<span class="badge badge-danger">${esc(label)}</span>`;
  if (lower.includes("sim") || lower.includes("low") || lower === "off") return `<span class="badge badge-green">${esc(label)}</span>`;
  return `<span class="badge badge-saffron">${esc(label)}</span>`;
}

// Flagship View: Personal Cooking Twin — Integrated Family Comparison Experience,
// Saved Reference Patterns, Learned Habits, and Cross-Cook Session Comparison.
export async function renderCookingTwinView({ container, store, api }) {
  const example = createJudgeDemoScenario();
  const isAuthed = store.isAuthenticated();

  let activeTab = "featured"; // "featured" | "compare" | "patterns" | "save"
  let profileFocus = "both"; // "both" | "aaji" | "sneha"
  let obsFilter = "all"; // "all" | "confirmed" | "uncertain" | "unavailable"
  let activeStageIndex = 0; // 0..4

  let patterns = [];
  let sessions = [];
  let comparison = null;
  const savedChoice = loadLastCompare();
  let selectedPatternId = savedChoice?.referencePatternId || null;
  let selectedSessionId = savedChoice?.sessionId || null;
  let errorMsg = "";

  if (isAuthed) {
    container.innerHTML = renderLoading("Loading Personal Cooking Twin...");
  }

  async function load({ autoCompare = false } = {}) {
    if (!store.isAuthenticated()) return;
    if (store.isDemoMode()) {
      const demo = store.getState().demo;
      patterns = demo.referencePatterns;
      sessions = demo.sessions;
      selectedPatternId = patterns.some((p) => p.patternId === selectedPatternId) ? selectedPatternId : (patterns[0]?.patternId || null);
      selectedSessionId = sessions.some((s) => s.sessionId === selectedSessionId) ? selectedSessionId : (sessions[0]?.sessionId || null);
      comparison = comparison || demo.demoComparison;
    } else {
      try {
        const [pRes, sRes] = await Promise.all([
          api.listReferencePatterns({ limit: 50 }),
          api.listSessions({ limit: 50 })
        ]);
        patterns = pRes.items || [];
        sessions = sRes.items || [];
        const hasSavedPattern = selectedPatternId && patterns.some((p) => p.patternId === selectedPatternId);
        const hasSavedSession = selectedSessionId && sessions.some((s) => s.sessionId === selectedSessionId);
        selectedPatternId = hasSavedPattern ? selectedPatternId : (patterns[0]?.patternId || null);
        selectedSessionId = hasSavedSession ? selectedSessionId : (sessions[0]?.sessionId || null);

        // Restore last comparison automatically across reloads when both persisted records still exist
        if (autoCompare && hasSavedPattern && hasSavedSession) {
          try {
            comparison = await api.compareTwin({ sessionId: selectedSessionId, referencePatternId: selectedPatternId });
          } catch { /* ignore if deleted or inaccessible */ }
        }
      } catch (err) {
        errorMsg = err.message;
      }
    }
  }
  await load({ autoCompare: true });
  // Show a signed-in cook's own live session comparison first once they have real sessions & patterns.
  if (store.isAuthenticated() && !store.isDemoMode() && patterns.length > 0 && sessions.length > 0) {
    activeTab = "compare";
  }

  function renderProfileCard(cook, { isReference = false, expanded = false } = {}) {
    return `
      <article class="card ${isReference ? "card-flagship" : ""} stack" data-profile-card="${esc(cook.id)}">
        <div class="row-between">
          <span class="eyebrow">${isReference ? "Reference Cook" : "Second Cook"}</span>
          <span class="badge ${isReference ? "badge-terracotta" : ""}">${esc(cook.styleTag)}</span>
        </div>
        <div>
          <h3 style="margin:0">${esc(cook.name)}</h3>
          <p class="field-hint" style="margin:0.15rem 0 0">${esc(cook.region)}</p>
        </div>
        <p class="muted" style="margin:0">${esc(cook.bio)}</p>
        <div class="row" style="font-size:0.84rem">
          <span class="badge badge-green">Duration: ${esc(cook.totalDurationLabel)}</span>
          ${cookHeatBadge(cook.heatPreference)}
        </div>
        <div>
          <strong style="font-size:0.85rem">${isReference ? "Family Measurements (Andaaz)" : "Recorded Measurements"}</strong>
          <ul class="twin-list">
            ${cook.familyMeasurements.map((m) => `<li>${esc(m)}</li>`).join("")}
          </ul>
        </div>
        <div>
          <strong style="font-size:0.85rem">Utensils Used</strong>
          <div class="row" style="margin-top:0.3rem">
            ${cook.utensils.map((u) => `<span class="badge">${esc(u)}</span>`).join("")}
          </div>
        </div>
        ${expanded ? `
          <div>
            <strong style="font-size:0.85rem">Signature Cooking Actions</strong>
            <div class="row" style="margin-top:0.3rem">
              ${cook.actions.map((a) => `<span class="badge badge-saffron">${esc(a)}</span>`).join("")}
            </div>
          </div>
          <div>
            <strong style="font-size:0.85rem">Full Cooking Sequence</strong>
            <ol class="twin-timeline" style="margin-top:0.4rem">
              ${cook.stages.map((st) => `
                <li>
                  <div class="row-between">
                    <strong>${esc(st.name)}</strong>
                    <span class="badge">${esc(st.heat)} &middot; ${esc(st.durationLabel)}</span>
                  </div>
                  <div class="field-hint">${esc(st.cue)}</div>
                </li>
              `).join("")}
            </ol>
          </div>
        ` : ""}
      </article>
    `;
  }

  function renderFeaturedTwinPanel() {
    const { dish, video, referenceCook: aaji, secondCook: sneha, ingredients, observations, comparison: cmp } = example;
    const filteredObs = obsFilter === "all"
      ? observations
      : observations.filter((o) => o.status === obsFilter);

    const stageCount = Math.min(aaji.stages.length, sneha.stages.length);
    const safeIdx = Math.max(0, Math.min(activeStageIndex, stageCount - 1));
    const aajiStage = aaji.stages[safeIdx];
    const snehaStage = sneha.stages[safeIdx];
    const pohaRecipeHref = store.isDemoMode() ? "#/recipes/demo_rcp_poha" : "#/recipes";

    return `
      <div class="stack" id="twin-featured-experience">
        <article class="card card-warm twin-dish-hero">
          <div class="twin-dish-art">${renderDishVisual({ dishType: "snack", title: "Kanda Poha" })}</div>
          <div class="stack" style="gap:0.45rem;flex:1">
            <div class="row-between" style="flex-wrap:wrap;gap:0.45rem">
              <div class="row" style="gap:0.45rem">
                <span class="eyebrow">Dish Comparison</span>
                <span class="badge badge-saffron">${esc(dish.cuisine)}</span>
                <span class="badge">${esc(dish.servings)} servings</span>
              </div>
              <span class="twin-subtle-tag">Example cooking profiles</span>
            </div>
            <h2 style="margin:0">${esc(dish.name)} &mdash; ${esc(aaji.name)} vs. ${esc(sneha.name)}</h2>
            <p class="muted" style="margin:0;max-width:68ch">${esc(dish.summary)}</p>
            <details class="twin-provenance-details">
              <summary>About this illustrative comparison &amp; evidence provenance</summary>
              <p class="field-hint" style="margin:0.45rem 0 0">
                These cooking profiles, observations, and comparisons use preloaded sample data to illustrate how Andaaz Se compares two family members' techniques.
                The embedded cooking video demonstrates in-app playback alongside timestamped evidence; the Maharashtrian Poha observations were not generated by live AI or extracted from this clip.
                Exact quantities and aroma cues that cannot be verified visually are explicitly marked uncertain or unavailable.
              </p>
            </details>
          </div>
        </article>

        <section class="stack" id="twin-profile-section">
          <div class="row-between" style="flex-wrap:wrap;gap:0.6rem">
            <div>
              <h2 style="margin:0">Cooking Profiles</h2>
              <p class="field-hint" style="margin:0.15rem 0 0">Switch between side-by-side view or inspect either cook's full habits.</p>
            </div>
            <div class="twin-segmented" id="twin-profile-switcher" role="group" aria-label="Select cooking profile view">
              <button type="button" class="twin-seg-btn ${profileFocus === "both" ? "active" : ""}" data-profile-focus="both">Side by Side</button>
              <button type="button" class="twin-seg-btn ${profileFocus === "aaji" ? "active" : ""}" data-profile-focus="aaji">Aaji (Reference)</button>
              <button type="button" class="twin-seg-btn ${profileFocus === "sneha" ? "active" : ""}" data-profile-focus="sneha">Sneha</button>
            </div>
          </div>

          ${profileFocus === "both"
            ? `<div class="grid-2">${renderProfileCard(aaji, { isReference: true })}${renderProfileCard(sneha)}</div>`
            : profileFocus === "aaji"
              ? renderProfileCard(aaji, { isReference: true, expanded: true })
              : renderProfileCard(sneha, { expanded: true })}
        </section>

        <section class="grid-2" id="twin-media-observations">
          <article class="card stack">
            <div class="row-between">
              <div>
                <span class="eyebrow">Cooking Recording</span>
                <h3 style="margin:0.1rem 0 0">Cooking Process Video</h3>
              </div>
              <button type="button" id="btn-twin-video-toggle" class="btn btn-secondary btn-sm">${iconSvg("play", 13)} Play Video</button>
            </div>
            <div class="twin-video-shell">
              <video
                id="twin-demo-video"
                class="twin-video-player"
                controls
                preload="metadata"
                playsinline
                src="${esc(video.url)}"
              >
                Your browser does not support HTML5 video playback.
              </video>
            </div>
            <p class="field-hint" style="margin:0">
              Use playback controls to scrub through the cooking flow. Upload your own family cooking clips anytime in <a href="#/media/video">Cook Now</a>.
            </p>
          </article>

          <article class="card stack">
            <div class="row-between" style="flex-wrap:wrap;gap:0.45rem">
              <div>
                <span class="eyebrow">Evidence &amp; Uncertainty</span>
                <h3 style="margin:0.1rem 0 0">Cooking Observations</h3>
              </div>
              <div class="twin-filter-pills" role="group" aria-label="Filter observations">
                <button type="button" class="twin-pill-btn ${obsFilter === "all" ? "active" : ""}" data-obs-filter="all">All (${observations.length})</button>
                <button type="button" class="twin-pill-btn ${obsFilter === "confirmed" ? "active" : ""}" data-obs-filter="confirmed">Confirmed</button>
                <button type="button" class="twin-pill-btn ${obsFilter === "uncertain" ? "active" : ""}" data-obs-filter="uncertain">Uncertain</button>
                <button type="button" class="twin-pill-btn ${obsFilter === "unavailable" ? "active" : ""}" data-obs-filter="unavailable">Not in Video</button>
              </div>
            </div>
            <div class="stack" style="gap:0.5rem">
              ${filteredObs.map((obs) => `
                <details class="twin-obs-card ${obs.status !== "confirmed" ? "twin-obs-muted" : ""}">
                  <summary class="twin-obs-summary">
                    <div class="row" style="gap:0.4rem">
                      <span class="badge mono">${esc(obs.timestamp)}</span>
                      <span class="badge">${esc(obs.category)}</span>
                      <strong>${esc(obs.label)}</strong>
                    </div>
                    ${observationEvidenceBadge(obs.status)}
                  </summary>
                  <div class="twin-obs-body">
                    <p style="margin:0;font-size:0.86rem">${esc(obs.evidence)}</p>
                    <div class="row" style="margin-top:0.35rem;font-size:0.78rem">
                      <span class="field-hint">Stage: <strong>${esc(obs.stage)}</strong></span>
                      <span class="field-hint">&middot; ${obs.recipeIncluded ? "Included in recipe draft" : "Held back until cook confirms"}</span>
                    </div>
                  </div>
                </details>
              `).join("")}
            </div>
          </article>
        </section>

        <article class="card stack" id="twin-stage-explorer">
          <div class="row-between" style="flex-wrap:wrap;gap:0.6rem">
            <div>
              <span class="eyebrow">Cooking Sequence &amp; Stages</span>
              <h2 style="margin:0.1rem 0 0">Step Through the Cook</h2>
            </div>
            <div class="row">
              <button type="button" id="btn-stage-prev" class="btn btn-secondary btn-sm" ${safeIdx <= 0 ? "disabled" : ""}>&larr; Previous Stage</button>
              <button type="button" id="btn-stage-next" class="btn btn-secondary btn-sm" ${safeIdx >= stageCount - 1 ? "disabled" : ""}>Next Stage &rarr;</button>
            </div>
          </div>

          <div class="twin-stage-tabs" role="tablist" aria-label="Cooking stages">
            ${STAGE_NAV_LABELS.slice(0, stageCount).map((label, idx) => `
              <button
                type="button"
                role="tab"
                aria-selected="${idx === safeIdx ? "true" : "false"}"
                class="twin-stage-tab ${idx === safeIdx ? "active" : ""}"
                data-stage-index="${idx}"
              >${esc(label)}</button>
            `).join("")}
          </div>

          <div class="grid-2" id="twin-stage-detail">
            <div class="card stack" style="background:var(--bg-warm-tint)">
              <div class="row-between">
                <span class="eyebrow">Aaji &middot; Stage ${aajiStage.order}</span>
                <div class="row">
                  <span class="badge badge-green">${esc(aajiStage.durationLabel)}</span>
                  ${cookHeatBadge(aajiStage.heat)}
                </div>
              </div>
              <h3 style="margin:0">${esc(aajiStage.name)}</h3>
              <p class="muted" style="margin:0"><strong>Sensory cue:</strong> ${esc(aajiStage.cue)}</p>
            </div>

            <div class="card stack">
              <div class="row-between">
                <span class="eyebrow">Sneha &middot; Stage ${snehaStage.order}</span>
                <div class="row">
                  <span class="badge">${esc(snehaStage.durationLabel)}</span>
                  ${cookHeatBadge(snehaStage.heat)}
                </div>
              </div>
              <h3 style="margin:0">${esc(snehaStage.name)}</h3>
              <p class="muted" style="margin:0"><strong>Observed cue:</strong> ${esc(snehaStage.cue)}</p>
            </div>
          </div>

          <div class="twin-sequence-strip">
            <div>
              <span class="eyebrow">Aaji's Order</span>
              <p style="margin:0.2rem 0 0;font-size:0.86rem">${esc(aaji.sequence.join(" → "))}</p>
            </div>
            <div>
              <span class="eyebrow">Sneha's Order</span>
              <p style="margin:0.2rem 0 0;font-size:0.86rem">${esc(sneha.sequence.join(" → "))}</p>
            </div>
          </div>
        </article>

        <article class="card stack" id="twin-ingredients-utensils">
          <div class="row-between">
            <div>
              <span class="eyebrow">Ingredients &amp; Utensils</span>
              <h2 style="margin:0.1rem 0 0">How Each Cook Handles the Same Ingredients</h2>
            </div>
            <span class="twin-subtle-tag">Illustrative comparison</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Ingredient</th>
                  <th>Aaji (Reference)</th>
                  <th>Sneha</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                ${ingredients.map((ing) => `
                  <tr>
                    <td><strong>${esc(ing.name)}</strong></td>
                    <td>${esc(ing.aaji)}</td>
                    <td>${esc(ing.sneha)}</td>
                    <td>${observationEvidenceBadge(ing.status)}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
          <div class="grid-2">
            <div class="card" style="background:var(--bg-warm-tint);padding:0.85rem">
              <span class="eyebrow">Aaji's Utensils</span>
              <div class="row" style="margin-top:0.35rem">
                ${aaji.utensils.map((u) => `<span class="badge badge-green">${esc(u)}</span>`).join("")}
              </div>
            </div>
            <div class="card" style="padding:0.85rem">
              <span class="eyebrow">Sneha's Utensils</span>
              <div class="row" style="margin-top:0.35rem">
                ${sneha.utensils.map((u) => `<span class="badge">${esc(u)}</span>`).join("")}
              </div>
            </div>
          </div>
        </article>

        <section class="stack" id="twin-style-comparison">
          <article class="card stack">
            <h2 style="margin:0">Key Cooking Style Differences</h2>
            <div class="twin-diff-grid">
              ${cmp.differences.map((d) => `
                <div class="twin-diff-card">
                  <div class="row-between">
                    <strong>${esc(d.dimension)}</strong>
                    <span class="badge badge-terracotta">Difference</span>
                  </div>
                  <div class="twin-diff-pair">
                    <div>
                      <span class="eyebrow">Aaji</span>
                      <p style="margin:0.15rem 0 0;font-size:0.86rem">${esc(d.aaji)}</p>
                    </div>
                    <div>
                      <span class="eyebrow">Sneha</span>
                      <p style="margin:0.15rem 0 0;font-size:0.86rem">${esc(d.sneha)}</p>
                    </div>
                  </div>
                  <p class="field-hint" style="margin:0.4rem 0 0"><strong>Why it matters:</strong> ${esc(d.impact)}</p>
                </div>
              `).join("")}
            </div>
          </article>

          <div class="grid-2">
            <article class="card stack">
              <h3 style="margin:0">What Both Cooks Share</h3>
              <ul class="twin-list">
                ${cmp.similarities.map((item) => `<li>${esc(item)}</li>`).join("")}
              </ul>
            </article>

            <article class="card stack">
              <h3 style="margin:0">Missing &amp; Uncertain Evidence</h3>
              <p class="field-hint" style="margin:0">Andaaz Se keeps gaps visible instead of guessing exact measurements or aroma cues.</p>
              <ul class="twin-list">
                ${cmp.missingEvidence.map((item) => `<li>${esc(item)}</li>`).join("")}
              </ul>
            </article>
          </div>
        </section>

        <article class="card card-flagship stack" id="twin-insights">
          <div>
            <span class="eyebrow">Personalized Learning Insights</span>
            <h2 style="margin:0.1rem 0 0">How Sneha Can Match Aaji's Poha Texture</h2>
          </div>
          <div class="grid-3">
            ${cmp.insights.map((ins) => `
              <div class="card stack" style="padding:0.9rem">
                <strong style="font-size:0.95rem">${esc(ins.title)}</strong>
                <p class="muted" style="margin:0;font-size:0.86rem">${esc(ins.detail)}</p>
              </div>
            `).join("")}
          </div>
        </article>

        <article class="card stack" id="twin-connected-actions">
          <div class="row-between" style="flex-wrap:wrap;gap:0.5rem">
            <div>
              <span class="eyebrow">Continue in Your Kitchen</span>
              <h3 style="margin:0.1rem 0 0">Connected Andaaz Se Workflows</h3>
            </div>
            <button type="button" id="btn-open-session-compare" class="btn btn-primary btn-sm">Compare Your Own Sessions &rarr;</button>
          </div>
          <div class="twin-connect-grid">
            <a href="${pohaRecipeHref}" class="twin-connect-card">
              <span class="eyebrow">${iconSvg("book", 14)} My Recipes</span>
              <strong>Explore Maharashtrian Poha &amp; Family Recipes</strong>
              <span class="field-hint">View ingredients, servings scaling, and family measurements.</span>
            </a>
            <a href="#/sessions" class="twin-connect-card">
              <span class="eyebrow">${iconSvg("flame", 14)} Cook Now</span>
              <strong>Start a Guided Cooking Session</strong>
              <span class="field-hint">Track stages, upload a cooking video, and log sensory cues.</span>
            </a>
            <a href="#/dadi-dictionary" class="twin-connect-card">
              <span class="eyebrow">${iconSvg("help", 14)} Kitchen Help</span>
              <strong>Look Up Fodni &amp; Andaaz Terms</strong>
              <span class="field-hint">Translate family cues in Dadi Dictionary or open Recipe Rescue.</span>
            </a>
          </div>
        </article>
      </div>
    `;
  }

  function renderComparisonPanel() {
    if (!store.isAuthenticated()) {
      return renderEmpty(
        "Sign in to compare your own cooking sessions",
        "Log in or open the sample kitchen to record cooking sessions, save your family's reference patterns, and run cross-cook comparisons.",
        `<a href="#/auth" class="btn btn-primary">Sign In / Register</a>`
      );
    }

    if (!comparison) {
      return renderEmpty(
        "Run a Cross-Cook Comparison",
        "Choose a Current Cook session and a Reference Cook pattern above to compare techniques, sequence, timing, proportions, and sensory cues."
      );
    }

    const score = comparison.overallAlignmentScore ?? 0;
    const range = comparison.alignmentRange || { min: Math.max(0, score - 10), max: Math.min(100, score + 10), marginPts: 10 };
    const sb = comparison.scoreBreakdown || {};
    const refProfile = comparison.referenceCookProfile || { cookLabel: comparison.referenceCookLabel || "Reference Cook" };
    const curProfile = comparison.currentCookProfile || { cookLabel: store.getActiveUser()?.name || "Current Cook", sessionId: comparison.sessionId };
    const seq = comparison.sequenceComparison || null;
    const props = comparison.proportionComparison || null;
    const matchedTechs = comparison.matchingTechniques || [];
    const missingEv = comparison.missingEvidence || [];
    const guidanceList = (comparison.nextGuidance || []).length > 0
      ? comparison.nextGuidance
      : (comparison.actionableNextSteps || []).map((g) => ({ guidance: g, priority: "review", evidenceExplanation: "", evidenceIds: [] }));
    const timelineHref = curProfile.sessionId ? `#/sessions/${encodeURIComponent(curProfile.sessionId)}/timeline` : "#/sessions";

    return `
      <section class="stack" id="twin-comparison-results">
        <div class="grid-2" id="twin-cook-profiles">
          <article class="card stack" style="background:var(--bg-warm-tint)">
            <div class="row-between">
              <span class="eyebrow">Reference Cook Profile</span>
              ${refProfile.recipeProvenance?.mediaId ? `<span class="badge badge-green">Video-Backed Recipe</span>` : `<span class="badge badge-terracotta">Reference Pattern</span>`}
            </div>
            <h3 style="margin:0">${esc(refProfile.cookLabel)} — ${esc(refProfile.title || "")}</h3>
            <div class="row" style="font-size:0.84rem">
              <span class="badge">${esc(refProfile.archetype || "Reference Cook")}</span>
              ${refProfile.dominantHeatLevel ? heatBadge(refProfile.dominantHeatLevel) : ""}
              <span class="badge badge-saffron">${fmtDuration(refProfile.totalReferenceDurationSec)} total (${esc(refProfile.stageCount || 0)} stages)</span>
            </div>
            ${(refProfile.familyMeasurements || []).length > 0 ? `
              <div style="font-size:0.84rem">
                <strong>Family Measurements:</strong>
                ${refProfile.familyMeasurements.slice(0, 4).map((fm) => `<span class="badge badge-terracotta">${esc(fm.ingredient)}: ${esc(fm.familyMeasurement || fm.andaazUnit)}</span>`).join(" ")}
              </div>
            ` : `<p class="field-hint" style="margin:0">No family measurements recorded on reference recipe.</p>`}
          </article>

          <article class="card stack" style="background:var(--bg-warm-tint)">
            <div class="row-between">
              <span class="eyebrow">Current Cook Profile</span>
              ${statusBadge(curProfile.status || "active")}
            </div>
            <h3 style="margin:0">${esc(curProfile.cookLabel)} — ${esc(curProfile.sessionTitle || "Cooking Session")}</h3>
            <div class="row" style="font-size:0.84rem">
              <span class="badge">${esc(curProfile.archetype || "Emerging Andaaz Cook")}</span>
              <span class="badge">${esc(curProfile.preferredHeatStyle || "balanced")} heat style</span>
              <span class="badge badge-saffron">Logged: ${curProfile.totalLoggedDurationSec ? fmtDuration(curProfile.totalLoggedDurationSec) : "No timestamps"}</span>
            </div>
            <div class="row-between" style="font-size:0.84rem">
              <span class="muted">Stages completed: <strong>${esc(curProfile.completedStagesCount ?? 0)} / ${esc(curProfile.totalStagesCount ?? 0)}</strong></span>
              <a href="${timelineHref}" class="btn btn-secondary btn-sm">Open Evidence Timeline &rarr;</a>
            </div>
          </article>
        </div>

        <article class="card card-flagship stack" id="twin-score-card">
          <div class="row-between" style="flex-wrap:wrap;gap:0.75rem">
            <div>
              <div class="row" style="margin-bottom:0.3rem">
                <span class="eyebrow">Cross-Cook Alignment vs ${esc(comparison.referenceCookLabel)}</span>
                <span class="badge badge-terracotta">Deterministic Rule Engine</span>
              </div>
              <h2 style="margin:0">${esc(comparison.alignmentBand?.replace(/_/g, " ").toUpperCase() || "ALIGNED")}</h2>
              <p class="muted" style="margin:0.25rem 0 0">
                Rounded to nearest 5 pts to avoid misleading precision &middot;
                Honest range: <strong class="mono">${esc(range.min)}–${esc(range.max)} / 100 (±${esc(range.marginPts)})</strong>
              </p>
            </div>
            <div class="alignment-ring" style="--pct:${score}" role="img" aria-label="Overall alignment score ${score} out of 100">
              <div class="alignment-ring-inner">
                <span class="alignment-score">${esc(score)}</span>
                <span class="muted" style="font-size:0.72rem">±${esc(range.marginPts)} pts</span>
              </div>
            </div>
          </div>

          <div class="grid-3">
            <div class="card">
              <div class="row-between"><span>Timing Alignment</span><strong class="mono">${esc(sb.timingAlignmentScore)}/100</strong></div>
              <div class="meter-track" style="margin:0.4rem 0"><div class="meter-fill" style="width:${sb.timingAlignmentScore || 0}%"></div></div>
              <span class="field-hint">Weight: 40% ${sb.timingEvidenceAvailable === false ? "(neutral baseline — no timestamps)" : ""}</span>
            </div>
            <div class="card">
              <div class="row-between"><span>Sensory Cues</span><strong class="mono">${esc(sb.sensoryCueAlignmentScore)}/100</strong></div>
              <div class="meter-track" style="margin:0.4rem 0"><div class="meter-fill green" style="width:${sb.sensoryCueAlignmentScore || 0}%"></div></div>
              <span class="field-hint">Weight: 40%</span>
            </div>
            <div class="card">
              <div class="row-between"><span>Heat &amp; Technique</span><strong class="mono">${esc(sb.heatAndTechniqueScore)}/100</strong></div>
              <div class="meter-track" style="margin:0.4rem 0"><div class="meter-fill" style="width:${sb.heatAndTechniqueScore || 0}%"></div></div>
              <span class="field-hint">Weight: 20% ${sb.penaltyPoints ? `(−${sb.penaltyPoints} pts rescue/warning penalty)` : ""}</span>
            </div>
          </div>

          ${sb.formula ? `
            <div class="card" style="padding:0.7rem 0.9rem;background:var(--bg-warm-tint);font-size:0.84rem" id="twin-formula-box">
              <strong>Transparent Calculation:</strong> <span class="mono">${esc(sb.formula)}</span>
            </div>
          ` : ""}

          <div class="alert ${comparison.lowConfidence || (comparison.conflictsDetected || []).length ? "alert-warn" : "alert-info"}">
            <div class="row-between" style="flex-wrap:wrap;gap:0.4rem">
              <strong>Confidence: ${Math.round((comparison.confidence || 0.5) * 100)}% (${esc(comparison.confidenceBand || "medium")})</strong>
            </div>
            ${(comparison.confidenceReasons || []).length > 0 ? `
              <ul style="margin:0.4rem 0 0 1.2rem;font-size:0.86rem">
                ${comparison.confidenceReasons.map((r) => `<li>${esc(r)}</li>`).join("")}
              </ul>
            ` : `<p class="field-hint" style="color:inherit;margin:0.25rem 0 0">Direct observations, timestamps, and stage logs support this comparison.</p>`}
          </div>

          ${missingEv.length > 0 ? `
            <div class="alert alert-warn" id="twin-missing-evidence">
              <strong>Missing Evidence (${missingEv.length}):</strong>
              <ul style="margin:0.35rem 0 0 1.2rem;font-size:0.85rem">
                ${missingEv.map((m) => `<li>${esc(m)}</li>`).join("")}
              </ul>
            </div>
          ` : ""}

          ${(comparison.conflictsDetected || []).length > 0 ? `
            <div class="alert alert-error" id="twin-conflicts">
              <strong>Evidence Conflicts Detected (${comparison.conflictsDetected.length}):</strong>
              <ul style="margin:0.35rem 0 0 1.2rem;font-size:0.85rem">
                ${comparison.conflictsDetected.map((c) => `<li>${esc(c.description)}</li>`).join("")}
              </ul>
            </div>
          ` : ""}
        </article>

        <div class="grid-2" id="twin-techniques-sequence">
          <article class="card stack">
            <div class="row-between">
              <h3 style="margin:0">Matching Techniques (${matchedTechs.length})</h3>
              <span class="badge badge-green">Evidence-Backed</span>
            </div>
            ${matchedTechs.length === 0
              ? `<p class="muted" style="margin:0;font-size:0.86rem">No matching heat, pacing, or sensory techniques verified yet.</p>`
              : `<ul style="margin:0;padding-left:1.2rem;display:flex;flex-direction:column;gap:0.4rem;font-size:0.86rem">
                  ${matchedTechs.map((m) => `
                    <li>
                      <span class="badge badge-green">${esc(m.dimension.replace(/_/g, " "))}</span>
                      ${esc(m.summary)}
                    </li>
                  `).join("")}
                </ul>`}
          </article>

          <article class="card stack">
            <div class="row-between">
              <h3 style="margin:0">Cooking Sequence Differences</h3>
              <span class="badge ${seq?.sequenceAligned ? "badge-green" : "badge-saffron"}">${seq?.sequenceAligned ? "Sequence Aligned" : "Differences Found"}</span>
            </div>
            ${seq ? `
              <div style="font-size:0.85rem" class="stack">
                <div><strong>Reference order:</strong> <span class="mono">${esc((seq.referenceSequence || []).join(" → ") || "Not classified")}</span></div>
                <div><strong>Current order:</strong> <span class="mono">${esc((seq.currentSequence || []).join(" → ") || "Not started")}</span></div>
                ${(seq.skippedStages || []).length > 0 ? `<div class="alert alert-warn" style="padding:0.5rem 0.7rem"><strong>Skipped / Pending:</strong> ${seq.skippedStages.map((s) => esc(s.name)).join(", ")}</div>` : ""}
                ${(seq.outOfOrderStages || []).length > 0 ? `<div class="alert alert-warn" style="padding:0.5rem 0.7rem"><strong>Out of order:</strong> ${seq.outOfOrderStages.map((s) => esc(s.note)).join(" ")}</div>` : ""}
                ${(seq.extraStages || []).length > 0 ? `<div class="field-hint"><strong>Extra stages in current session:</strong> ${seq.extraStages.map((s) => esc(s.name)).join(", ")}</div>` : ""}
              </div>
            ` : `<p class="muted" style="margin:0">Sequence data unavailable.</p>`}
          </article>
        </div>

        <article class="card stack" id="twin-proportions">
          <div class="row-between">
            <h3 style="margin:0">Ingredient &amp; Proportion Differences</h3>
            <span class="badge ${props?.evidenceAvailable ? "badge-green" : ""}">${props?.evidenceAvailable ? "Evidence Supported" : "Insufficient Quantity Evidence"}</span>
          </div>
          <p class="muted" style="margin:0;font-size:0.86rem">${esc(props?.note || "Ingredient proportions are only compared when quantified amounts or deviations are logged.")}</p>
          ${(props?.differences || []).length > 0 ? `
            <ul style="margin:0;padding-left:1.2rem;display:flex;flex-direction:column;gap:0.4rem;font-size:0.86rem">
              ${props.differences.map((d) => `
                <li>
                  <strong>${esc(d.ingredient)}</strong>
                  <span class="badge">${esc(d.source === "session_deviation" ? "Logged Deviation" : "Recipe Ratio")}</span>
                  — ${esc(d.explanation)}
                </li>
              `).join("")}
            </ul>
          ` : ""}
        </article>

        <article class="card stack" id="twin-guidance">
          <div class="row-between">
            <h3 style="margin:0">Personalised Guidance &amp; Evidence Backing</h3>
            <a href="${timelineHref}" class="btn btn-secondary btn-sm">Inspect Full Evidence Timeline</a>
          </div>
          <ol style="margin:0 0 0 1.25rem;display:flex;flex-direction:column;gap:0.65rem">
            ${guidanceList.map((item) => `
              <li>
                <div>
                  ${item.priority ? `<span class="badge ${item.priority === "immediate" ? "badge-danger" : "badge-saffron"}">${esc(item.priority)}</span>` : ""}
                  <strong>${esc(item.guidance)}</strong>
                </div>
                ${item.evidenceExplanation ? `<div class="field-hint" style="margin-top:0.2rem"><strong>Evidence:</strong> ${esc(item.evidenceExplanation)}</div>` : ""}
                ${(item.evidenceIds || []).length > 0 ? `<div class="row" style="margin-top:0.2rem">${item.evidenceIds.slice(0, 4).map((id) => `<span class="badge mono">${esc(id)}</span>`).join("")}</div>` : ""}
              </li>
            `).join("")}
          </ol>
        </article>

        <article class="card stack" id="twin-stage-table">
          <h3>Stage-by-Stage Comparison</h3>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Timing (Yours vs Ref)</th>
                  <th>Heat</th>
                  <th>Sensory Cues</th>
                  <th>Coaching Guidance &amp; Evidence</th>
                </tr>
              </thead>
              <tbody>
                ${(comparison.stageComparisons || []).map((st) => `
                  <tr>
                    <td>
                      <strong>${esc(st.order)}. ${esc(st.name)}</strong>
                      <div class="field-hint">${esc(st.canonicalStage || "")} &middot; ${esc(st.learnerStatus)}</div>
                    </td>
                    <td class="mono">
                      ${st.timingAvailable === false ? "Not recorded" : fmtDuration(st.learnerDurationSec)} vs ${fmtDuration(st.referenceDurationSec)}
                      <div><span class="badge ${st.pacingVerdict === "on_pace" ? "badge-green" : st.pacingVerdict === "too_fast" ? "badge-danger" : "badge-saffron"}">${esc(st.pacingVerdict)}</span></div>
                    </td>
                    <td>
                      ${st.learnerHeat ? heatBadge(st.learnerHeat) : "—"}
                      <div class="field-hint">Ref: ${esc(st.referenceHeat || "—")} ${st.heatMatch === false ? "(mismatch)" : st.heatMatch === true ? "(match)" : ""}</div>
                    </td>
                    <td>
                      ${(st.matchedCues || []).map((c) => `<span class="badge badge-green">✓ ${esc(c)}</span>`).join(" ")}
                      ${(st.missingCues || []).map((c) => `<span class="badge badge-danger">Missing: ${esc(c)}</span>`).join(" ")}
                      ${(st.matchedCues || []).length === 0 && (st.missingCues || []).length === 0 ? `<span class="muted">None recorded</span>` : ""}
                    </td>
                    <td>
                      <div>${esc(st.coachingTip)}</div>
                      ${st.evidenceExplanation ? `<div class="field-hint">${esc(st.evidenceExplanation)}</div>` : ""}
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </article>

        <article class="card stack">
          <div class="row-between">
            <h3 style="margin:0">Evidence Provenance References (${(comparison.evidenceReferences || []).length})</h3>
            <a href="${timelineHref}" class="muted" style="font-size:0.84rem">View Session Timeline &rarr;</a>
          </div>
          ${(comparison.evidenceReferences || []).length === 0
            ? `<p class="muted" style="margin:0;font-size:0.86rem">No stage logs, frames, or observations recorded yet.</p>`
            : `
              <div class="row">
                ${comparison.evidenceReferences.map((ref) => `
                  <div class="card" style="padding:0.65rem 0.85rem;background:var(--bg-warm-tint)">
                    <div class="row">${provenanceBadge(ref.provenanceClass)} <span class="mono" style="font-size:0.75rem">${esc(ref.type)} · ${esc(ref.id)}</span></div>
                    <div style="font-size:0.84rem;margin-top:0.25rem">${esc(ref.summary)}</div>
                  </div>
                `).join("")}
              </div>
            `}
        </article>
      </section>
    `;
  }

  function renderPatternsPanel() {
    if (!store.isAuthenticated()) {
      return renderEmpty(
        "Sign in to manage Reference Patterns",
        "Your family's saved Reference Patterns appear here once you sign in and complete a cooking session.",
        `<a href="#/auth" class="btn btn-primary">Sign In / Register</a>`
      );
    }
    if (patterns.length === 0) {
      return renderEmpty("No Reference Patterns saved yet", "Complete a cooking session and save it in the 'Save Reference Pattern' tab so family members can compare against your style.");
    }
    return `
      <div class="stack">
        ${patterns.map((p) => {
          const habits = p.learnedHabits || {};
          const proportions = habits.ingredientProportions || [];
          const stageTimings = habits.cookingDurations?.byStage || [];
          return `
            <article class="card stack">
              <div class="row-between" style="flex-wrap:wrap;gap:0.5rem">
                <div>
                  <span class="badge badge-terracotta">Cook: ${esc(p.cookLabel)}</span>
                  <span class="badge">${esc(p.visibility)}</span>
                  <span class="badge badge-saffron">${fmtDuration(p.totalReferenceDurationSec)} total</span>
                  ${p.recipeProvenance?.mediaId ? `<span class="badge badge-green">Video-Backed Recipe</span>` : ""}
                  <h3 style="margin-top:0.4rem">${esc(p.title)}</h3>
                </div>
                <div class="row">
                  <button class="btn btn-primary btn-sm" data-use-pattern="${esc(p.patternId)}" type="button">Compare Against This</button>
                  ${store.getActiveUser() && p.userId === store.getActiveUser().userId ? `<button class="btn btn-danger btn-sm" data-del-pattern="${esc(p.patternId)}" type="button">Delete</button>` : ""}
                </div>
              </div>
              ${p.notes ? `<p class="muted" style="margin:0">${esc(p.notes)}</p>` : ""}

              ${habits.heatPreferences ? `
                <div class="grid-3">
                  <div class="card" style="background:var(--bg-warm-tint)">
                    <span class="eyebrow">Heat &amp; Technique</span>
                    <p style="margin:0">Dominant heat: <strong>${esc(habits.heatPreferences.dominantHeatLevel)}</strong> (${esc(habits.heatPreferences.preferredHeatStyle)})</p>
                    <p class="field-hint">Sequence: ${esc((habits.techniquePreferences?.canonicalStageSequence || []).join(" → ") || "—")}</p>
                    ${stageTimings.length > 0 ? `<div class="field-hint">Timing: ${stageTimings.map((st) => `${esc(st.name)} (${fmtDuration(st.sec)})`).join(", ")}</div>` : ""}
                  </div>
                  <div class="card" style="background:var(--bg-warm-tint)">
                    <span class="eyebrow">Proportions &amp; Family Cues</span>
                    ${(habits.familyMeasurements || []).map((fm) => `<div style="font-size:0.84rem"><strong>${esc(fm.ingredient)}:</strong> ${esc(fm.familyMeasurement || fm.andaazUnit)}</div>`).join("")}
                    ${proportions.slice(0, 4).map((pr) => `<div class="field-hint">${esc(pr.ingredient)}: ${esc(pr.quantity)}${esc(pr.unit || "")} (${esc(pr.ratioToBase)}× ${esc(pr.baseIngredient)})</div>`).join("")}
                    ${(habits.familyMeasurements || []).length === 0 && proportions.length === 0 ? `<span class="muted">Not recorded</span>` : ""}
                  </div>
                  <div class="card" style="background:var(--bg-warm-tint)">
                    <span class="eyebrow">Key Sensory Cues</span>
                    <div class="row">${(habits.sensoryCues || []).slice(0, 6).map((c) => `<span class="badge badge-green">${esc(c)}</span>`).join("") || `<span class="muted">Not recorded</span>`}</div>
                  </div>
                </div>
              ` : ""}
            </article>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderSavePatternPanel() {
    if (!store.isAuthenticated()) {
      return renderEmpty(
        "Sign in to save a Reference Pattern",
        "Complete a cooking session under Cook Now, then freeze it here as a family reference pattern.",
        `<a href="#/auth" class="btn btn-primary">Sign In / Register</a>`
      );
    }
    const completedSessions = sessions.filter((s) => s.status === "completed");
    return `
      <form id="save-pattern-form" class="card stack" style="max-width:680px">
        <h3>Freeze a Completed Session as a Family Reference Pattern</h3>
        <p class="muted">Captures learned habit dimensions so anyone in the family can cook alongside your exact timing, heat, and sensory milestones.</p>
        <div class="form-grid">
          <div class="field full">
            <label for="sp-session">Completed Session *</label>
            <select id="sp-session" name="sessionId" required>
              ${completedSessions.map((s) => `<option value="${esc(s.sessionId)}">${esc(s.title)}</option>`).join("") || `<option value="">Complete a cooking session first</option>`}
            </select>
          </div>
          <div class="field">
            <label for="sp-cook">Cook Label (e.g. Sunita Aaji)</label>
            <input id="sp-cook" name="cookLabel" value="${esc(store.getActiveUser()?.name || "")}" required />
          </div>
          <div class="field">
            <label for="sp-vis">Visibility</label>
            <select id="sp-vis" name="visibility">
              <option value="public">Public (family can compare)</option>
              <option value="private">Private (only me)</option>
            </select>
          </div>
          <div class="field full">
            <label for="sp-title">Pattern Title</label>
            <input id="sp-title" name="title" placeholder="e.g. Aaji's Gold-Standard Pithla" />
          </div>
          <div class="field full">
            <label for="sp-notes">Heirloom Notes</label>
            <textarea id="sp-notes" name="notes" placeholder="What defines the signature taste or technique?"></textarea>
          </div>
        </div>
        <div><button class="btn btn-primary" type="submit" ${completedSessions.length === 0 ? "disabled" : ""}>Save Reference Pattern</button></div>
      </form>
    `;
  }

  function draw() {
    container.innerHTML = `
      <section class="stack">
        <div>
          <span class="eyebrow">Cooking Twin</span>
          <h1>Personal Cooking Twin</h1>
          <p class="lead">
            Understand how your family actually cooks—ingredients, utensils, timing, heat, and sensory cues—and compare two cooks side by side with clear, evidence-backed guidance.
          </p>
        </div>
        ${renderCookingTwinSubnav("twin")}

        ${errorMsg ? renderErrorBox(errorMsg) : ""}

        <div class="tabs" role="tablist">
          <button type="button" class="tab-btn ${activeTab === "featured" ? "active" : ""}" data-twin-tab="featured">Maharashtrian Poha: Aaji vs. Sneha</button>
          <button type="button" class="tab-btn ${activeTab === "compare" ? "active" : ""}" data-twin-tab="compare">Your Session Comparisons</button>
          <button type="button" class="tab-btn ${activeTab === "patterns" ? "active" : ""}" data-twin-tab="patterns">Reference Patterns${store.isAuthenticated() ? ` (${patterns.length})` : ""}</button>
          <button type="button" class="tab-btn ${activeTab === "save" ? "active" : ""}" data-twin-tab="save">+ Save Reference Pattern</button>
        </div>

        ${activeTab === "featured" ? renderFeaturedTwinPanel() : ""}

        ${activeTab === "compare" ? `
          ${store.isAuthenticated() ? `
            <form id="twin-compare-form" class="card card-warm form-grid">
              <div class="field">
                <label for="tc-session">Current Cook's Session</label>
                <select id="tc-session" name="sessionId" required>
                  ${sessions.map((s) => `<option value="${esc(s.sessionId)}" ${s.sessionId === selectedSessionId ? "selected" : ""}>${esc(s.title)} (${esc(s.status)})</option>`).join("") || `<option value="">No sessions yet</option>`}
                </select>
              </div>
              <div class="field">
                <label for="tc-pattern">Reference Cook's Pattern</label>
                <select id="tc-pattern" name="referencePatternId" required>
                  ${patterns.map((p) => `<option value="${esc(p.patternId)}" ${p.patternId === selectedPatternId ? "selected" : ""}>${esc(p.title)} — ${esc(p.cookLabel)}</option>`).join("") || `<option value="">No reference patterns available</option>`}
                </select>
              </div>
              <div class="field full">
                <button class="btn btn-primary" type="submit" ${sessions.length === 0 || patterns.length === 0 ? "disabled" : ""}>Compare Session Against Reference Pattern</button>
              </div>
            </form>
          ` : ""}
          ${renderComparisonPanel()}
        ` : ""}

        ${activeTab === "patterns" ? renderPatternsPanel() : ""}
        ${activeTab === "save" ? renderSavePatternPanel() : ""}
      </section>
    `;

    // Main tab switcher
    container.querySelectorAll("[data-twin-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.twinTab;
        draw();
      });
    });

    // Featured Cooking Twin interactions
    container.querySelectorAll("[data-profile-focus]").forEach((btn) => {
      btn.addEventListener("click", () => {
        profileFocus = btn.dataset.profileFocus;
        draw();
      });
    });

    container.querySelectorAll("[data-obs-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        obsFilter = btn.dataset.obsFilter;
        draw();
      });
    });

    container.querySelectorAll("[data-stage-index]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeStageIndex = Number(btn.dataset.stageIndex) || 0;
        draw();
      });
    });

    container.querySelector("#btn-stage-prev")?.addEventListener("click", () => {
      if (activeStageIndex > 0) {
        activeStageIndex -= 1;
        draw();
      }
    });

    container.querySelector("#btn-stage-next")?.addEventListener("click", () => {
      const maxIdx = Math.min(example.referenceCook.stages.length, example.secondCook.stages.length) - 1;
      if (activeStageIndex < maxIdx) {
        activeStageIndex += 1;
        draw();
      }
    });

    container.querySelector("#btn-open-session-compare")?.addEventListener("click", () => {
      activeTab = "compare";
      draw();
    });

    // Play / Pause toggle wired to the HTML5 <video> element
    const videoEl = container.querySelector("#twin-demo-video");
    const videoToggleBtn = container.querySelector("#btn-twin-video-toggle");
    if (videoEl && videoToggleBtn) {
      const syncLabel = () => {
        videoToggleBtn.textContent = videoEl.paused ? "Play Video" : "Pause Video";
      };
      videoToggleBtn.addEventListener("click", () => {
        if (videoEl.paused) {
          videoEl.play?.().catch(() => {});
        } else {
          videoEl.pause?.();
        }
        syncLabel();
      });
      videoEl.addEventListener?.("play", syncLabel);
      videoEl.addEventListener?.("pause", syncLabel);
      videoEl.addEventListener?.("ended", syncLabel);
    }

    // Existing Reference Pattern & Cross-Cook Compare interactions
    container.querySelectorAll("[data-use-pattern]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedPatternId = btn.dataset.usePattern;
        activeTab = "compare";
        draw();
      });
    });

    container.querySelectorAll("[data-del-pattern]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.delPattern;
        if (store.isDemoMode()) {
          store.getState().demo.referencePatterns = store.getState().demo.referencePatterns.filter((p) => p.patternId !== id);
          showToast("Reference pattern deleted.", "info");
          await load();
          draw();
          return;
        }
        try {
          await api.deleteReferencePattern(id);
          showToast("Reference pattern deleted.", "info");
          await load();
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelector("#twin-compare-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      selectedSessionId = String(fd.get("sessionId"));
      selectedPatternId = String(fd.get("referencePatternId"));
      saveLastCompare(selectedSessionId, selectedPatternId);

      if (store.isDemoMode()) {
        comparison = store.getState().demo.demoComparison;
        showToast("Comparison refreshed.", "info");
        draw();
        return;
      }
      try {
        comparison = await api.compareTwin({ sessionId: selectedSessionId, referencePatternId: selectedPatternId });
        showToast(`Alignment calculated: ${comparison.overallAlignmentScore}/100`, "success");
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#save-pattern-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        sessionId: String(fd.get("sessionId")),
        cookLabel: String(fd.get("cookLabel") || "").trim(),
        title: String(fd.get("title") || "").trim() || undefined,
        visibility: String(fd.get("visibility") || "public"),
        notes: String(fd.get("notes") || "").trim()
      };
      if (store.isDemoMode()) {
        const ses = sessions.find((s) => s.sessionId === body.sessionId);
        patterns.unshift({
          patternId: `demo_pat_${Date.now()}`,
          cookLabel: body.cookLabel,
          title: body.title || `${body.cookLabel}'s ${ses?.title || "Dish"}`,
          visibility: body.visibility,
          notes: body.notes,
          totalReferenceDurationSec: ses?.expectedDurationSec || 600,
          learnedHabits: patterns[0]?.learnedHabits || {}
        });
        showToast("Reference pattern saved!", "success");
        activeTab = "patterns";
        draw();
        return;
      }
      try {
        const created = await api.createReferencePattern(body);
        selectedPatternId = created.patternId;
        showToast("Reference Cooking Pattern saved!", "success");
        await load();
        activeTab = "patterns";
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  draw();
}
