import { esc, renderCookingTwinSubnav, renderErrorBox, renderLoading, showToast } from "../ui/dom.mjs";

export async function renderCookingDnaView({ container, store, api }) {
  container.innerHTML = renderLoading("Analyzing your Cooking DNA...");
  let dna = null;
  let errorMsg = "";

  async function load() {
    if (store.isDemoMode()) {
      dna = store.getState().demo.cookingDna;
    } else {
      try {
        dna = await api.getDna();
      } catch (err) {
        errorMsg = err.message;
      }
    }
  }
  await load();

  function draw() {
    if (errorMsg || !dna) {
      container.innerHTML = renderErrorBox(errorMsg || "Unable to load Cooking DNA.");
      return;
    }

    const fp = dna.flavorProfile || {};
    const t = dna.tendencies || {};
    const stats = dna.stats || {};

    container.innerHTML = `
      <section class="stack">
        <div class="row-between">
          <div>
            <span class="eyebrow">Cooking Twin</span>
            <h1>Cooking DNA Profile — ${esc(dna.archetype || "Emerging Andaaz Cook")}</h1>
            <p class="muted">Computed from ${esc(stats.completedSessions || 0)} completed sessions and ${esc(stats.totalRescues || 0)} rescue events.</p>
          </div>
          <button id="btn-recompute-dna" class="btn btn-secondary btn-sm" type="button">Recompute</button>
        </div>
        ${renderCookingTwinSubnav("dna")}

        <div class="grid-4">
          <div class="card"><span class="muted">Heat Style</span><h3>${esc(t.preferredHeatStyle || "balanced")}</h3></div>
          <div class="card"><span class="muted">Timing Delta</span><h3 class="mono">${t.avgTimingDeltaPct > 0 ? "+" : ""}${esc(t.avgTimingDeltaPct ?? 0)}%</h3></div>
          <div class="card"><span class="muted">Improvisation</span><h3 class="mono">${esc(t.improvisationIndex ?? 25)}/100</h3></div>
          <div class="card"><span class="muted">Rescue Success</span><h3 class="mono">${t.rescueSuccessRate !== null && t.rescueSuccessRate !== undefined ? `${t.rescueSuccessRate}%` : "—"}</h3></div>
        </div>

        <div class="grid-2" style="align-items:start">
          <form id="dna-prefs-form" class="card stack">
            <h3>Flavor Affinity Profile</h3>
            ${Object.entries(fp).map(([key, val]) => `
              <div class="field">
                <label>${esc(key.replace(/([A-Z])/g, " $1"))}: <strong class="mono" id="dna-val-${key}">${esc(val)}</strong>/100</label>
                <input type="range" name="${esc(key)}" min="0" max="100" value="${esc(val)}" />
              </div>
            `).join("")}
            <button class="btn btn-primary btn-sm" type="submit">Update Palate Preferences</button>
          </form>

          <section class="stack">
            <form id="dna-cal-form" class="card card-warm stack">
              <h3>Personal Gesture Calibration</h3>
              <p class="muted">Weighed your own pinch or fistful once? Anchor it here so Gesture-to-Quantity adapts automatically.</p>
              <div class="form-grid">
                <div class="field">
                  <label>Gesture</label>
                  <select name="gesture">
                    ${["chutki", "teen_ungli_chutki", "mutthi", "anjali", "katori_standard", "karchi"].map((g) => `<option value="${g}">${g}</option>`).join("")}
                  </select>
                </div>
                <div class="field">
                  <label>Multiplier (0.5 – 2.0)</label>
                  <input name="multiplier" type="number" step="0.05" min="0.5" max="2.0" value="0.95" required />
                </div>
              </div>
              <button class="btn btn-green btn-sm" type="submit">Save Gesture Calibration</button>
              <div class="row" style="margin-top:0.5rem">
                ${Object.entries(dna.gestureCalibrations || {}).map(([g, m]) => `<span class="badge badge-green">${esc(g)}: ${esc(m)}x</span>`).join("") || `<span class="muted">No personal calibrations saved yet.</span>`}
              </div>
            </form>

            <div class="card stack">
              <h3>Top Cuisines &amp; Dishes</h3>
              <div class="row">
                ${(stats.topCuisines || []).map((c) => `<span class="badge badge-saffron">${esc(c.name)} (${esc(c.count)})</span>`).join("") || `<span class="muted">Complete sessions to discover cuisine affinities.</span>`}
              </div>
            </div>
          </section>
        </div>
      </section>
    `;

    container.querySelectorAll('input[type="range"]').forEach((sl) => {
      sl.addEventListener("input", () => {
        const lbl = container.querySelector(`#dna-val-${sl.name}`);
        if (lbl) lbl.textContent = sl.value;
      });
    });

    container.querySelector("#btn-recompute-dna")?.addEventListener("click", async () => {
      if (store.isDemoMode()) {
        showToast("Demo Cooking DNA refreshed.", "info");
        return;
      }
      try {
        dna = await api.recomputeDna();
        showToast("Cooking DNA recomputed from live history!", "success");
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#dna-prefs-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const patch = {};
      for (const [k, v] of fd.entries()) patch[k] = Number(v);

      if (store.isDemoMode()) {
        Object.assign(dna.flavorProfile, patch);
        showToast("Demo palate preferences updated!", "success");
        draw();
        return;
      }
      try {
        dna = await api.updateDna(patch);
        showToast("Cooking DNA updated!", "success");
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#dna-cal-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = { gesture: String(fd.get("gesture")), multiplier: Number(fd.get("multiplier")) };
      if (store.isDemoMode()) {
        dna.gestureCalibrations[body.gesture] = body.multiplier;
        showToast("Demo gesture calibration saved!", "success");
        draw();
        return;
      }
      try {
        dna = await api.calibrateGesture(body);
        showToast(`Calibrated ${body.gesture} to ${body.multiplier}x!`, "success");
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  draw();
}
