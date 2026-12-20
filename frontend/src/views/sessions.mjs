import {
  esc,
  fmtDuration,
  heatBadge,
  provenanceBadge,
  renderCookNowSubnav,
  renderEmpty,
  renderErrorBox,
  renderLoading,
  showToast,
  statusBadge
} from "../ui/dom.mjs";
import { iconSvg } from "../ui/icons.mjs";

function formatClockMmSs(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export async function renderSessionsListView({ container, store, api, navigate }) {
  container.innerHTML = renderLoading("Loading your cooking sessions...");
  let sessions = [];
  let recipes = [];
  let errorMsg = "";

  if (store.isDemoMode()) {
    sessions = store.getState().demo.sessions;
    recipes = store.getState().demo.recipes;
  } else {
    try {
      const [sRes, rRes] = await Promise.all([api.listSessions({ limit: 30 }), api.listRecipes({ scope: "mine", limit: 30 })]);
      sessions = sRes.items || [];
      recipes = rRes.items || [];
    } catch (err) {
      errorMsg = err.message;
    }
  }

  container.innerHTML = `
    <section class="stack">
      <div class="row-between">
        <div>
          <span class="eyebrow">Cook Now</span>
          <h1>Cooking Sessions</h1>
        </div>
        <a href="#/media/video" class="btn btn-secondary btn-sm">Upload Cooking Video</a>
      </div>
      ${renderCookNowSubnav("sessions")}

      ${errorMsg ? renderErrorBox(errorMsg) : ""}

      <form id="start-session-form" class="card card-warm form-grid">
        <div class="field">
          <label for="s-recipe">Start from Family Recipe (optional)</label>
          <select id="s-recipe" name="recipeId">
            <option value="">Freestyle / Improvisation Cook</option>
            ${recipes.map((r) => `<option value="${esc(r.recipeId)}">${esc(r.title)} (${esc(r.servings)} srv)</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="s-title">Or Freestyle Dish Title</label>
          <input id="s-title" name="title" placeholder="e.g. Evening Kanda Poha" />
        </div>
        <div class="field">
          <label for="s-dish">Dish Type</label>
          <select id="s-dish" name="dishType">
            ${["curry", "dal", "dry_sabzi", "snack", "bread", "rice", "chutney", "sweet"].map((d) => `<option value="${d}">${d}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="s-servings">Servings</label>
          <input id="s-servings" name="servings" type="number" min="1" max="50" value="2" />
        </div>
        <div class="field full">
          <button class="btn btn-primary" type="submit">Light the Stove — Start Session</button>
        </div>
      </form>

      ${sessions.length === 0
        ? renderEmpty("No cooking sessions logged yet", "Start a session above to track stages, capture evidence frames, and build your Cooking DNA.")
        : `
          <div class="grid-2">
            ${sessions.map((s) => `
              <article class="card stack">
                <div class="row-between">
                  <h3><a href="#/sessions/${esc(s.sessionId)}">${esc(s.title)}</a></h3>
                  ${statusBadge(s.status)}
                </div>
                <p class="muted" style="font-size:0.86rem">
                  ${esc(s.cuisine || "Indian")} &middot; ${esc(s.dishType || "curry")} &middot;
                  Expected: ${fmtDuration(s.expectedDurationSec)}
                  ${s.actualDurationSec ? ` &middot; Actual: ${fmtDuration(s.actualDurationSec)}` : ""}
                </p>
                <div class="row">
                  <a href="#/sessions/${esc(s.sessionId)}" class="btn btn-primary btn-sm">Workspace</a>
                  <a href="#/sessions/${esc(s.sessionId)}/stages" class="btn btn-secondary btn-sm">Stages</a>
                  <a href="#/sessions/${esc(s.sessionId)}/timeline" class="btn btn-secondary btn-sm">Timeline</a>
                </div>
              </article>
            `).join("")}
          </div>
        `}
    </section>
  `;

  container.querySelector("#start-session-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const recipeId = String(fd.get("recipeId") || "");
    const title = String(fd.get("title") || "").trim();
    const dishType = String(fd.get("dishType") || "curry");
    const servings = Number(fd.get("servings")) || 2;

    if (!recipeId && title.length < 2) {
      showToast("Pick a recipe or enter a freestyle dish title.", "error");
      return;
    }

    if (store.isDemoMode()) {
      const rcp = recipes.find((r) => r.recipeId === recipeId);
      const sid = `demo_ses_${Date.now()}`;
      store.getState().demo.sessions.unshift({
        sessionId: sid,
        recipeId: recipeId || null,
        title: title || rcp.title,
        cuisine: rcp?.cuisine || "Maharashtrian",
        dishType: rcp?.dishType || dishType,
        servings,
        status: "active",
        startedAt: new Date().toISOString(),
        expectedDurationSec: 600,
        stages: (rcp?.stages || [
          { name: "Prep & mise en place", instruction: "Gather aromatics", expectedDurationSec: 180, heatLevel: "off", sensoryCues: ["aromatics_ready"] },
          { name: "Main cook", instruction: "Cook by sensory cues", expectedDurationSec: 420, heatLevel: "medium", sensoryCues: ["aroma_bloomed"] }
        ]).map((st, idx) => ({
          stageId: `demo_stg_${idx + 1}_${Date.now()}`,
          order: idx + 1,
          name: st.name,
          instruction: st.instruction,
          status: idx === 0 ? "in_progress" : "pending",
          heatLevel: st.heatLevel || "medium",
          expectedDurationSec: st.expectedDurationSec || 180,
          actualDurationSec: null,
          expectedCues: st.sensoryCues || [],
          confirmedCues: []
        })),
        frames: [],
        observations: []
      });
      showToast("Demo session started!", "success");
      navigate(`#/sessions/${sid}`);
      return;
    }

    try {
      const body = recipeId ? { recipeId, servings } : { title, dishType, servings };
      const created = await api.startSession(body);
      showToast("Cooking session started!", "success");
      navigate(`#/sessions/${created.sessionId}`);
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

function sessionNavTabs(sessionId, active) {
  return renderCookNowSubnav(active, sessionId);
}

export async function renderSessionWorkspaceView({ container, store, api, params, navigate, signal }) {
  const sid = params.sessionId;
  container.innerHTML = renderLoading("Opening cooking studio...");

  let session = null;
  let linkedRecipe = null;
  let errorMsg = "";
  let currentStepIdx = 0;
  const checkedIngredients = new Set();

  // Interactive per-stage countdown timer (cleaned up cleanly on unmount/abort)
  let timerRemainingSec = 180;
  let timerRunning = false;
  let timerHandle = null;
  let lastTimedStageId = null;

  function stopTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
    timerRunning = false;
  }

  signal?.addEventListener?.("abort", stopTimer);

  async function load() {
    if (store.isDemoMode()) {
      session = store.getState().demo.sessions.find((s) => s.sessionId === sid) || null;
      if (!session) errorMsg = "Demo session not found.";
      else if (session.recipeId) {
        linkedRecipe = store.getState().demo.recipes.find((r) => r.recipeId === session.recipeId) || null;
      }
    } else {
      try {
        session = await api.getSession(sid);
        if (session?.recipeId) {
          linkedRecipe = await api.getRecipe(session.recipeId).catch(() => null);
        }
      } catch (err) {
        errorMsg = err.message;
      }
    }
    if (session?.stages?.length) {
      const inProgIdx = session.stages.findIndex((s) => s.status === "in_progress");
      if (inProgIdx >= 0 && lastTimedStageId === null) currentStepIdx = inProgIdx;
    }
  }
  await load();

  function syncTimerForStage(stage) {
    if (!stage) return;
    if (stage.stageId !== lastTimedStageId) {
      stopTimer();
      lastTimedStageId = stage.stageId;
      timerRemainingSec = Number(stage.expectedDurationSec) > 0 ? Number(stage.expectedDurationSec) : 180;
    }
  }

  function draw() {
    if (errorMsg || !session) {
      stopTimer();
      container.innerHTML = `${renderErrorBox(errorMsg || "Session not found.")}<p style="margin-top:1rem"><a href="#/sessions" class="btn btn-secondary">&larr; All Sessions</a></p>`;
      return;
    }

    const stages = session.stages || [];
    const safeIdx = stages.length > 0 ? Math.max(0, Math.min(currentStepIdx, stages.length - 1)) : 0;
    currentStepIdx = safeIdx;
    const activeStage = stages[safeIdx] || null;
    syncTimerForStage(activeStage);

    const completedStages = stages.filter((s) => s.status === "completed" || s.status === "skipped").length;
    const pct = stages.length > 0 ? Math.round((completedStages / stages.length) * 100) : 0;
    const ingredients = linkedRecipe?.ingredients || [];

    container.innerHTML = `
      <section class="stack" id="cooking-studio-workspace">
        <div class="row-between">
          <div>
            <a href="#/sessions" class="muted">&larr; All Sessions</a>
            <h1>${esc(session.title)}</h1>
            <div class="row">
              ${statusBadge(session.status)}
              <span class="badge">${esc(session.servings)} servings</span>
              <span class="badge">${iconSvg("clock", 13)} Expected: ${fmtDuration(session.expectedDurationSec)}</span>
              ${session.actualDurationSec ? `<span class="badge badge-green">Actual: ${fmtDuration(session.actualDurationSec)}</span>` : ""}
            </div>
          </div>
          <div class="row">
            ${session.status === "active" ? `<button id="btn-pause" class="btn btn-secondary btn-sm" type="button">Pause</button>` : ""}
            ${session.status === "paused" ? `<button id="btn-resume" class="btn btn-primary btn-sm" type="button">Resume</button>` : ""}
            <a href="#/media/video" class="btn btn-secondary btn-sm">${iconSvg("video", 15)} Upload &amp; Analyse Video</a>
            <a href="#/rescue" class="btn btn-danger btn-sm">SOS Recipe Rescue</a>
            <button id="btn-delete-session" class="btn btn-ghost btn-sm" type="button">Delete</button>
          </div>
        </div>

        ${sessionNavTabs(sid, "workspace")}

        <section class="card stack">
          <div class="row-between">
            <h3 style="margin:0">Cooking Progress</h3>
            <strong class="mono">${pct}% (${completedStages}/${stages.length} stages)</strong>
          </div>
          <div class="meter-track"><div class="meter-fill green" style="width:${pct}%"></div></div>
          <div class="row">
            <a href="#/sessions/${esc(sid)}/stages" class="btn btn-secondary btn-sm">All Stages View</a>
            <a href="#/sessions/${esc(sid)}/timeline" class="btn btn-secondary btn-sm">Evidence Timeline (${(session.frames || []).length} frames)</a>
            <a href="#/media/video" class="btn btn-secondary btn-sm">Upload Cooking Video</a>
          </div>
        </section>

        ${activeStage ? `
          <div class="grid-2" style="grid-template-columns:1.35fr 0.65fr;align-items:start">
            <article class="studio-stage-card stack" id="studio-active-stage">
              <div class="row-between">
                <div class="row">
                  <span class="eyebrow" style="margin:0">Step ${safeIdx + 1} of ${stages.length}</span>
                  ${statusBadge(activeStage.status)}
                  ${heatBadge(activeStage.heatLevel)}
                </div>
                <span class="badge">Target ${fmtDuration(activeStage.expectedDurationSec)}</span>
              </div>

              <h2 style="margin:0">${esc(activeStage.name)}</h2>
              <p style="margin:0;font-size:1.02rem;line-height:1.6">${esc(activeStage.instruction)}</p>

              ${(activeStage.expectedCues || []).length > 0 ? `
                <div class="stack" style="gap:0.4rem">
                  <span class="field-hint">Tap sensory cues as you notice them:</span>
                  <div class="row">
                    ${activeStage.expectedCues.map((c) => {
                      const confirmed = (activeStage.confirmedCues || []).includes(c);
                      return `<button type="button" class="chip-btn ${confirmed ? "active" : ""}" data-studio-cue="${esc(c)}">${confirmed ? iconSvg("check", 14) : "+"} ${esc(c.replace(/_/g, " "))}</button>`;
                    }).join("")}
                  </div>
                </div>
              ` : ""}

              <div class="studio-timer-box" id="studio-timer">
                <div>
                  <span class="eyebrow" style="margin:0">${iconSvg("timer", 14)} Stage Timer</span>
                  <div class="studio-timer-readout" id="studio-timer-readout">${formatClockMmSs(timerRemainingSec)}</div>
                </div>
                <div class="row">
                  <button type="button" id="btn-timer-toggle" class="btn btn-primary btn-sm">${timerRunning ? "Pause Timer" : "Start Timer"}</button>
                  <button type="button" id="btn-timer-reset" class="btn btn-secondary btn-sm">Reset</button>
                </div>
              </div>

              <div class="row-between" style="padding-top:0.5rem;border-top:1px solid var(--border)">
                <button type="button" id="btn-studio-prev" class="btn btn-secondary btn-sm" ${safeIdx <= 0 ? "disabled" : ""}>&larr; Previous Step</button>
                <div class="row">
                  ${activeStage.status === "pending" ? `<button type="button" class="btn btn-primary btn-sm" data-studio-status="in_progress">Start Stage</button>` : ""}
                  ${activeStage.status === "in_progress" ? `<button type="button" class="btn btn-green btn-sm" data-studio-status="completed">Mark Step Done</button>` : ""}
                  <button type="button" id="btn-studio-next" class="btn btn-secondary btn-sm" ${safeIdx >= stages.length - 1 ? "disabled" : ""}>Next Step &rarr;</button>
                </div>
              </div>
            </article>

            <aside class="card stack" id="studio-ingredient-checklist">
              <div class="row-between">
                <h3 style="margin:0">Ingredient Checklist</h3>
                <span class="badge">${checkedIngredients.size}/${ingredients.length}</span>
              </div>
              ${ingredients.length === 0 ? `
                <p class="muted" style="margin:0;font-size:0.86rem">Freestyle session — start from a recipe in <a href="#/recipes">My Recipes</a> to get a live ingredient checklist here.</p>
              ` : `
                <div class="stack" style="gap:0.45rem">
                  ${ingredients.map((ing, i) => {
                    const key = `${ing.name}_${i}`;
                    const checked = checkedIngredients.has(key);
                    return `
                      <label class="checklist-item ${checked ? "checked" : ""}">
                        <input type="checkbox" data-ing-check="${esc(key)}" ${checked ? "checked" : ""} />
                        <span>
                          <strong>${esc(ing.name)}</strong>
                          <div class="field-hint">${esc(ing.familyMeasurement || ing.andaazUnit || (ing.quantity !== null && ing.quantity !== undefined ? `${ing.quantity} ${ing.unit || ""}` : "By taste"))}</div>
                        </span>
                      </label>
                    `;
                  }).join("")}
                </div>
              `}
            </aside>
          </div>
        ` : ""}

        ${session.status !== "completed" && session.status !== "abandoned" ? `
          <form id="complete-session-form" class="card card-warm stack">
            <h3>Complete Cooking Session &amp; Update Cooking DNA</h3>
            <p class="muted">Rate how the dish turned out—your ratings feed directly into your Cooking DNA and Personal Cooking Twin.</p>
            <div class="form-grid">
              <div class="field"><label>Overall (1–5)</label><input name="overall" type="number" min="1" max="5" value="5" /></div>
              <div class="field"><label>Spice (1–5)</label><input name="spice" type="number" min="1" max="5" value="4" /></div>
              <div class="field"><label>Salt (1–5)</label><input name="salt" type="number" min="1" max="5" value="3" /></div>
              <div class="field"><label>Aroma (1–5)</label><input name="aroma" type="number" min="1" max="5" value="5" /></div>
              <div class="field full">
                <label>Sensory Notes</label>
                <textarea name="sensoryNotes" placeholder="What cues stood out? Any adjustments for next time?">${esc(session.sensoryNotes || "")}</textarea>
              </div>
            </div>
            <div class="row">
              <button class="btn btn-green" type="submit">Complete Session &amp; Recompute DNA</button>
            </div>
          </form>
        ` : `
          <div class="alert alert-success">
            <strong>Session ${esc(session.status)}!</strong> Ready to freeze this cook as a <a href="#/twin">Personal Cooking Twin Reference Pattern</a>.
          </div>
        `}
      </section>
    `;

    // Studio step navigation, checklist, timer & stage actions
    container.querySelector("#btn-studio-prev")?.addEventListener("click", () => {
      if (currentStepIdx > 0) {
        currentStepIdx -= 1;
        draw();
      }
    });

    container.querySelector("#btn-studio-next")?.addEventListener("click", () => {
      if (currentStepIdx < stages.length - 1) {
        currentStepIdx += 1;
        draw();
      }
    });

    container.querySelector("#btn-timer-toggle")?.addEventListener("click", () => {
      if (timerRunning) {
        stopTimer();
        draw();
        return;
      }
      timerRunning = true;
      const btn = container.querySelector("#btn-timer-toggle");
      if (btn) btn.textContent = "Pause Timer";
      timerHandle = setInterval(() => {
        if (timerRemainingSec > 0) {
          timerRemainingSec -= 1;
          const readout = container.querySelector("#studio-timer-readout");
          if (readout) readout.textContent = formatClockMmSs(timerRemainingSec);
        } else {
          stopTimer();
          showToast(`Stage timer complete for "${activeStage?.name || "step"}"!`, "success");
          draw();
        }
      }, 1000);
    });

    container.querySelector("#btn-timer-reset")?.addEventListener("click", () => {
      stopTimer();
      timerRemainingSec = Number(activeStage?.expectedDurationSec) > 0 ? Number(activeStage.expectedDurationSec) : 180;
      draw();
    });

    container.querySelectorAll("[data-ing-check]").forEach((box) => {
      box.addEventListener("change", () => {
        const key = box.dataset.ingCheck;
        if (box.checked) checkedIngredients.add(key);
        else checkedIngredients.delete(key);
        draw();
      });
    });

    container.querySelectorAll("[data-studio-cue]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!activeStage) return;
        const cue = btn.dataset.studioCue;
        if (store.isDemoMode()) {
          if (!activeStage.confirmedCues.includes(cue)) activeStage.confirmedCues.push(cue);
          draw();
          return;
        }
        try {
          await api.updateStage(sid, activeStage.stageId, { confirmedCues: [cue] });
          showToast(`Confirmed cue: ${cue}`, "success");
          await load();
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelectorAll("[data-studio-status]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!activeStage) return;
        const nextStatus = btn.dataset.studioStatus;
        if (store.isDemoMode()) {
          activeStage.status = nextStatus;
          if (nextStatus === "completed") activeStage.actualDurationSec = activeStage.expectedDurationSec;
          if (nextStatus === "completed" && currentStepIdx < stages.length - 1) currentStepIdx += 1;
          draw();
          return;
        }
        try {
          await api.updateStage(sid, activeStage.stageId, { status: nextStatus });
          showToast(`Stage marked ${nextStatus.replace("_", " ")}.`, "success");
          await load();
          if (nextStatus === "completed" && currentStepIdx < stages.length - 1) currentStepIdx += 1;
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelector("#btn-pause")?.addEventListener("click", async () => {
      if (store.isDemoMode()) {
        session.status = "paused";
        draw();
        return;
      }
      try {
        await api.pauseSession(sid);
        await load();
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#btn-resume")?.addEventListener("click", async () => {
      if (store.isDemoMode()) {
        session.status = "active";
        draw();
        return;
      }
      try {
        await api.resumeSession(sid);
        await load();
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#btn-delete-session")?.addEventListener("click", async () => {
      if (store.isDemoMode()) {
        const demo = store.getState().demo;
        demo.sessions = demo.sessions.filter((s) => s.sessionId !== sid);
        showToast("Demo session deleted.", "info");
        navigate("#/sessions");
        return;
      }
      try {
        await api.deleteSession(sid);
        showToast("Cooking session deleted.", "info");
        navigate("#/sessions");
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#complete-session-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        sensoryNotes: String(fd.get("sensoryNotes") || "").trim(),
        ratings: {
          overall: Number(fd.get("overall")) || 4,
          spice: Number(fd.get("spice")) || 3,
          salt: Number(fd.get("salt")) || 3,
          aroma: Number(fd.get("aroma")) || 4
        }
      };
      if (store.isDemoMode()) {
        session.status = "completed";
        session.actualDurationSec = session.expectedDurationSec;
        session.ratings = body.ratings;
        showToast("Demo session completed!", "success");
        draw();
        return;
      }
      try {
        await api.completeSession(sid, body);
        showToast("Session completed & Cooking DNA updated!", "success");
        await load();
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  draw();
  return stopTimer;
}

export async function renderStageTrackerView({ container, store, api, params }) {
  const sid = params.sessionId;
  container.innerHTML = renderLoading("Loading stage tracker...");

  let stageData = null;
  let recognitionOutput = null;
  let errorMsg = "";

  async function load() {
    if (store.isDemoMode()) {
      const ses = store.getState().demo.sessions.find((s) => s.sessionId === sid);
      if (!ses) {
        errorMsg = "Demo session not found.";
        return;
      }
      const done = ses.stages.filter((s) => s.status === "completed" || s.status === "skipped").length;
      stageData = {
        sessionId: sid,
        progressPct: ses.stages.length ? Math.round((done / ses.stages.length) * 100) : 0,
        stages: ses.stages
      };
    } else {
      try {
        stageData = await api.listStages(sid);
      } catch (err) {
        errorMsg = err.message;
      }
    }
  }
  await load();

  function draw() {
    if (errorMsg || !stageData) {
      container.innerHTML = renderErrorBox(errorMsg || "Stages unavailable.");
      return;
    }

    container.innerHTML = `
      <section class="stack">
        <div class="row-between">
          <div>
            <span class="eyebrow">Cooking Stage Tracker</span>
            <h1>Step-by-Step Sensory Checkpoints</h1>
          </div>
          <strong class="mono">${esc(stageData.progressPct)}% complete</strong>
        </div>

        ${sessionNavTabs(sid, "stages")}

        <div class="stack">
          ${(stageData.stages || []).map((st) => `
            <article class="card stack">
              <div class="row-between">
                <div>
                  <h3>${esc(st.order)}. ${esc(st.name)}</h3>
                  <div class="row" style="margin-top:0.25rem">
                    ${statusBadge(st.status)}
                    ${heatBadge(st.heatLevel)}
                    <span class="badge">Expected: ${fmtDuration(st.expectedDurationSec)}</span>
                    ${st.actualDurationSec ? `<span class="badge badge-green">Actual: ${fmtDuration(st.actualDurationSec)}</span>` : ""}
                  </div>
                </div>
                <div class="row">
                  ${st.status === "pending" ? `<button class="btn btn-primary btn-sm" data-transition="${esc(st.stageId)}" data-to="in_progress">Start Stage</button>` : ""}
                  ${st.status === "in_progress" ? `<button class="btn btn-green btn-sm" data-transition="${esc(st.stageId)}" data-to="completed">Mark Completed</button>` : ""}
                  ${st.status === "in_progress" ? `<button class="btn btn-danger btn-sm" data-transition="${esc(st.stageId)}" data-to="rescued">Mark Rescued</button>` : ""}
                  ${st.status === "pending" ? `<button class="btn btn-secondary btn-sm" data-del-stage="${esc(st.stageId)}">Remove</button>` : ""}
                </div>
              </div>
              <p style="margin:0">${esc(st.instruction)}</p>
              <div class="row">
                <span class="muted" style="font-size:0.82rem">Expected cues:</span>
                ${(st.expectedCues || []).map((c) => {
                  const confirmed = (st.confirmedCues || []).includes(c);
                  return `<button type="button" class="badge ${confirmed ? "badge-green" : ""}" data-cue-stage="${esc(st.stageId)}" data-cue="${esc(c)}">${confirmed ? "✓ " : "+ "}${esc(c)}</button>`;
                }).join("")}
              </div>
            </article>
          `).join("")}
        </div>

        <form id="add-stage-form" class="card form-grid">
          <div class="field">
            <label for="as-name">Add Custom Stage</label>
            <input id="as-name" name="name" placeholder="e.g. Finishing Ghee Tadka" required />
          </div>
          <div class="field">
            <label for="as-heat">Heat &amp; Expected Sec</label>
            <div class="row">
              <select id="as-heat" name="heatLevel">
                ${["off", "sim", "low", "medium", "medium_high", "high"].map((h) => `<option value="${h}" ${h === "medium" ? "selected" : ""}>${h}</option>`).join("")}
              </select>
              <input name="expectedDurationSec" type="number" min="10" value="180" style="width:100px" />
            </div>
          </div>
          <div class="field full">
            <label for="as-inst">Instruction *</label>
            <input id="as-inst" name="instruction" placeholder="Pour sizzling jeera-garlic ghee over dal" required />
          </div>
          <div class="field full">
            <button class="btn btn-secondary btn-sm" type="submit">+ Append Stage to Session</button>
          </div>
        </form>

        <section class="card card-warm stack">
          <div class="row-between">
            <h3>Stage Recognition Assistant (Rule Engine v1)</h3>
            <span class="badge badge-terracotta">Deterministic Rules (usesNeuralModel: false)</span>
          </div>
          <form id="recognize-stage-form" class="form-grid">
            <div class="field">
              <label for="rec-transcript">What is happening in the pan?</label>
              <input id="rec-transcript" name="transcript" placeholder="e.g. Mustard seeds spluttering for fodni" />
            </div>
            <div class="field">
              <label for="rec-heat">Current Heat</label>
              <select id="rec-heat" name="heatLevel">
                ${["off", "sim", "low", "medium", "medium_high", "high"].map((h) => `<option value="${h}">${h}</option>`).join("")}
              </select>
            </div>
            <div class="field full">
              <button class="btn btn-secondary btn-sm" type="submit">Recognize Canonical Stage</button>
            </div>
          </form>
          ${recognitionOutput ? `
            <div class="alert ${recognitionOutput.lowConfidence ? "alert-warn" : "alert-success"}">
              <strong>Predicted Stage:</strong> ${esc(recognitionOutput.predictedStage)}
              &middot; <strong>Confidence:</strong> ${Math.round(recognitionOutput.confidence * 100)}% (${esc(recognitionOutput.confidenceBand)})
              ${recognitionOutput.conflicts?.length ? `<div style="margin-top:0.35rem"><strong>Conflicts:</strong> ${esc(recognitionOutput.conflicts.join("; "))}</div>` : ""}
              <div class="field-hint" style="color:inherit;margin-top:0.25rem">${esc((recognitionOutput.explanation || []).join(" · "))}</div>
            </div>
          ` : ""}
        </section>
      </section>
    `;

    container.querySelectorAll("[data-transition]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const stgId = btn.dataset.transition;
        const to = btn.dataset.to;
        if (store.isDemoMode()) {
          const st = stageData.stages.find((s) => s.stageId === stgId);
          if (st) {
            st.status = to;
            if (to === "completed") st.actualDurationSec = st.expectedDurationSec;
          }
          await load();
          draw();
          return;
        }
        try {
          await api.updateStage(sid, stgId, { status: to });
          showToast(`Stage updated to ${to}`, "success");
          await load();
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelectorAll("[data-cue-stage]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const stgId = btn.dataset.cueStage;
        const cue = btn.dataset.cue;
        if (store.isDemoMode()) {
          const st = stageData.stages.find((s) => s.stageId === stgId);
          if (st && !st.confirmedCues.includes(cue)) st.confirmedCues.push(cue);
          draw();
          return;
        }
        try {
          await api.updateStage(sid, stgId, { confirmedCues: [cue] });
          showToast(`Confirmed cue: ${cue}`, "success");
          await load();
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelectorAll("[data-del-stage]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const stgId = btn.dataset.delStage;
        if (store.isDemoMode()) {
          const ses = store.getState().demo.sessions.find((s) => s.sessionId === sid);
          ses.stages = ses.stages.filter((s) => s.stageId !== stgId);
          await load();
          draw();
          return;
        }
        try {
          await api.deleteStage(sid, stgId);
          showToast("Pending stage removed.", "info");
          await load();
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelector("#add-stage-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        name: String(fd.get("name") || "").trim(),
        instruction: String(fd.get("instruction") || "").trim(),
        heatLevel: String(fd.get("heatLevel") || "medium"),
        expectedDurationSec: Number(fd.get("expectedDurationSec")) || 180
      };
      if (store.isDemoMode()) {
        const ses = store.getState().demo.sessions.find((s) => s.sessionId === sid);
        ses.stages.push({ stageId: `demo_stg_${Date.now()}`, order: ses.stages.length + 1, ...body, status: "pending", expectedCues: [], confirmedCues: [] });
        await load();
        draw();
        return;
      }
      try {
        await api.addStage(sid, body);
        showToast("Custom stage added!", "success");
        await load();
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#recognize-stage-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const transcript = String(fd.get("transcript") || "").trim();
      const heatLevel = String(fd.get("heatLevel") || "medium");
      if (store.isDemoMode()) {
        const lower = transcript.toLowerCase();
        const predicted = lower.includes("fodni") || lower.includes("splutter") ? "tempering"
          : lower.includes("sim") || lower.includes("cover") ? "simmering"
          : lower.includes("bhun") || lower.includes("roast") ? "roasting"
          : lower.includes("garnish") || lower.includes("lemon") ? "finishing"
          : "mixing";
        recognitionOutput = { predictedStage: predicted, confidence: 0.78, confidenceBand: "high", lowConfidence: false, conflicts: [], explanation: [`Demo preview rule match for "${transcript || heatLevel}"`] };
        draw();
        return;
      }
      try {
        recognitionOutput = await api.recognizeStage({ transcript, heatLevel });
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  draw();
}

export async function renderEvidenceTimelineView({ container, store, api, params }) {
  const sid = params.sessionId;
  container.innerHTML = renderLoading("Building multimodal evidence timeline...");

  let timeline = null;
  let stages = [];
  let sessionMedia = [];
  let errorMsg = "";

  async function load() {
    if (store.isDemoMode()) {
      const ses = store.getState().demo.sessions.find((s) => s.sessionId === sid);
      if (!ses) {
        errorMsg = "Demo session not found.";
        return;
      }
      stages = ses.stages || [];
      sessionMedia = store.getState().demo.media || [];
      timeline = {
        sessionId: sid,
        title: ses.title,
        status: ses.status,
        aiVisionApplied: false,
        stats: { totalFrames: ses.frames.length, totalObservations: ses.observations.length, conflictsCount: 1, progressPct: ses.progressPct || 50 },
        conflicts: store.getState().demo.demoComparison.conflictsDetected,
        events: [
          { type: "session_started", timestampSec: 0, title: `Started cooking: ${ses.title}`, provenanceClass: "observed_fact" },
          ...ses.frames.map((f) => ({ type: "evidence_frame", timestampSec: f.timestampSec, title: f.caption, provenanceClass: "user_entered", details: { visualCues: f.visualCues } })),
          ...ses.observations.map((o) => ({ type: `observation:${o.modality}`, timestampSec: o.timestampSec, title: o.payload.text, provenanceClass: o.provenanceClass, details: o }))
        ].sort((a, b) => a.timestampSec - b.timestampSec)
      };
    } else {
      try {
        const [tl, stRes, mRes] = await Promise.all([api.getTimeline(sid), api.listStages(sid), api.listMedia({ sessionId: sid, limit: 20 })]);
        timeline = tl;
        stages = stRes.stages || [];
        sessionMedia = mRes.items || [];
      } catch (err) {
        errorMsg = err.message;
      }
    }
  }
  await load();

  function draw() {
    if (errorMsg || !timeline) {
      container.innerHTML = renderErrorBox(errorMsg || "Evidence timeline unavailable.");
      return;
    }

    container.innerHTML = `
      <section class="stack">
        <div class="row-between">
          <div>
            <span class="eyebrow">Multimodal Evidence Timeline</span>
            <h1>${esc(timeline.title)}</h1>
          </div>
          <div class="row">
            <span class="badge">${esc(timeline.stats?.totalFrames || 0)} frames</span>
            <span class="badge badge-saffron">${esc(timeline.stats?.totalObservations || 0)} observations</span>
            <span class="badge">aiVisionApplied: false</span>
          </div>
        </div>

        ${sessionNavTabs(sid, "timeline")}

        ${(timeline.conflicts || []).length > 0 ? `
          <div class="alert alert-warn" role="alert">
            <strong>Cross-Modality Conflict(s) Detected:</strong>
            <ul style="margin:0.4rem 0 0 1.2rem">
              ${timeline.conflicts.map((c) => `<li>${esc(c.description)}</li>`).join("")}
            </ul>
          </div>
        ` : ""}

        <div class="grid-2" style="align-items:start">
          <section class="card stack">
            <h3>Chronological Events</h3>
            <div class="timeline-list">
              ${(timeline.events || []).map((ev) => {
                const dotCls = ev.type.includes("rescue") ? "danger"
                  : ev.type.includes("completed") ? "green"
                  : ev.type.includes("observation") ? "saffron" : "";
                return `
                  <div class="timeline-item card" style="padding:0.9rem;background:var(--bg-warm-tint)">
                    <span class="timeline-dot ${dotCls}" aria-hidden="true"></span>
                    <div class="row-between">
                      <strong>${esc(ev.title)}</strong>
                      <span class="mono muted">${fmtDuration(ev.timestampSec)}</span>
                    </div>
                    <div class="row" style="margin-top:0.35rem">
                      <span class="badge">${esc(ev.type)}</span>
                      ${ev.provenanceClass ? provenanceBadge(ev.provenanceClass) : ""}
                    </div>
                    ${ev.details?.visualCues?.length ? `<div class="row" style="margin-top:0.35rem">${ev.details.visualCues.map((c) => `<span class="badge badge-green">${esc(c)}</span>`).join("")}</div>` : ""}
                  </div>
                `;
              }).join("")}
            </div>
          </section>

          <section class="card stack">
            <h3>Add Evidence Frame or Observation</h3>
            <form id="add-obs-form" class="stack">
              <div class="field">
                <label for="obs-type">Record Type</label>
                <select id="obs-type" name="recordType">
                  <option value="frame">Visual Evidence Frame (cues)</option>
                  <option value="speech_transcript">Speech / Voice Note (user_entered)</option>
                  <option value="ingredient_measurement">Ingredient Measurement (user_entered)</option>
                </select>
              </div>
              <div class="field">
                <label for="obs-stage">Link to Stage</label>
                <select id="obs-stage" name="stageId">
                  <option value="">General session event</option>
                  ${stages.map((s) => `<option value="${esc(s.stageId)}">${esc(s.order)}. ${esc(s.name)}</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label for="obs-media">Attach Uploaded Media (optional)</label>
                <select id="obs-media" name="mediaId">
                  <option value="">No media attached</option>
                  ${sessionMedia.map((m) => `<option value="${esc(m.mediaId)}">${esc(m.fileName || m.mediaId)} (${esc(m.kind)})</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label for="obs-ts">Timestamp (seconds into cook)</label>
                <input id="obs-ts" name="timestampSec" type="number" min="0" value="180" />
              </div>
              <div class="field">
                <label for="obs-text">Caption / Transcript Note *</label>
                <textarea id="obs-text" name="text" required placeholder="e.g. Oil separating along rim of kadhai; raw besan smell gone"></textarea>
              </div>
              <div class="field">
                <label for="obs-cues">Visual Cues (comma-separated, for frames)</label>
                <input id="obs-cues" name="visualCues" placeholder="oil_separation, golden_brown, mustard_splutter" />
              </div>
              <button class="btn btn-primary" type="submit">Add to Evidence Timeline</button>
            </form>
          </section>
        </div>
      </section>
    `;

    container.querySelector("#add-obs-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const recordType = String(fd.get("recordType"));
      const stageId = String(fd.get("stageId") || "") || undefined;
      const mediaId = String(fd.get("mediaId") || "") || undefined;
      const timestampSec = Number(fd.get("timestampSec")) || 0;
      const text = String(fd.get("text") || "").trim();
      const cues = String(fd.get("visualCues") || "").split(",").map((s) => s.trim()).filter(Boolean);

      if (!text) {
        showToast("Please enter a caption or note.", "error");
        return;
      }

      if (store.isDemoMode()) {
        const ses = store.getState().demo.sessions.find((s) => s.sessionId === sid);
        if (recordType === "frame") {
          ses.frames.push({ frameId: `demo_frm_${Date.now()}`, stageId, timestampSec, caption: text, visualCues: cues });
        } else {
          ses.observations.push({ observationId: `demo_obs_${Date.now()}`, stageId, modality: recordType, provenanceClass: "user_entered", timestampSec, payload: { text } });
        }
        showToast("Added to demo timeline!", "success");
        await load();
        draw();
        return;
      }

      try {
        if (recordType === "frame") {
          await api.addFrame(sid, { stageId, mediaId, timestampSec, caption: text, visualCues: cues });
        } else {
          await api.addObservation(sid, {
            modality: recordType,
            provenanceClass: "user_entered",
            source: "manual_entry",
            stageId,
            mediaId,
            timestampSec,
            payload: { text }
          });
        }
        showToast("Observation recorded with provenance!", "success");
        await load();
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  draw();
}
