import { esc, provenanceBadge, renderCookingTwinSubnav, renderErrorBox, showToast } from "../ui/dom.mjs";

const QUICK_GESTURES = [
  { id: "chutki", label: "Chutki (2-finger pinch)", ml: 0.65 },
  { id: "teen_ungli_chutki", label: "3-Finger Chutki", ml: 1.8 },
  { id: "mutthi", label: "Mutthi (Fistful)", ml: 45 },
  { id: "anjali", label: "Anjali (2 Cupped Palms)", ml: 95 },
  { id: "katori_small", label: "Chhoti Vati / Katori", ml: 110 },
  { id: "katori_standard", label: "Standard Katori", ml: 150 },
  { id: "karchi", label: "Karchi (Ladle)", ml: 50 },
  { id: "drizzle_circle", label: "Kadhai Drizzle Circle", ml: 14 }
];

const DEMO_DENSITY = { poha: 0.28, besan: 0.52, salt: 1.22, namak: 1.22, haldi: 0.62, shengdane: 0.62, oil: 0.91, jowar_flour: 0.56, rice: 0.82 };

export async function renderGesturesView({ container, store, api }) {
  const user = store.getActiveUser();
  let gesturesList = QUICK_GESTURES;
  if (!store.isDemoMode()) {
    try {
      const cat = await api.listGestures();
      if (Array.isArray(cat?.gestures) && cat.gestures.length > 0) {
        gesturesList = cat.gestures.map((g) => ({ id: g.id, label: g.label, ml: g.baseVolumeMl }));
      }
    } catch { /* fallback to built-in catalog when offline */ }
  }
  let selectedGesture = "mutthi";
  let result = null;
  let errorMsg = "";

  function draw() {
    container.innerHTML = `
      <section class="stack">
        <div>
          <span class="eyebrow">Cooking Twin</span>
          <h1>Gesture-to-Quantity Intelligence</h1>
          <p class="lead">
            Convert <em>mutthi</em>, <em>chutki</em>, <em>vati</em>, and <em>karchi</em> using ingredient bulk density,
            hand calibration, utensil fill level, and honest uncertainty ranges.
          </p>
        </div>
        ${renderCookingTwinSubnav("gestures")}

        ${errorMsg ? renderErrorBox(errorMsg) : ""}

        <div class="grid-2" style="align-items:start">
          <form id="gesture-form" class="card card-warm stack">
            <h3>1. Select Gesture (${gesturesList.length})</h3>
            <div class="grid-2">
              ${gesturesList.map((g) => `
                <button type="button" class="btn btn-sm ${selectedGesture === g.id ? "btn-primary" : "btn-secondary"}" data-pick-gesture="${esc(g.id)}">
                  ${esc(g.label)}
                </button>
              `).join("")}
            </div>

            <h3>2. Ingredient, Utensil &amp; Context</h3>
            <div class="form-grid">
              <div class="field">
                <label for="g-ing">Ingredient *</label>
                <input id="g-ing" name="ingredient" value="poha" placeholder="poha, besan, haldi, namak, shengdane" required />
              </div>
              <div class="field">
                <label for="g-count">Count</label>
                <input id="g-count" name="count" type="number" step="0.25" min="0.25" max="50" value="2" />
              </div>
              <div class="field">
                <label for="g-hand">Hand Size</label>
                <select id="g-hand" name="handSize">
                  <option value="small" ${user?.handSize === "small" ? "selected" : ""}>Small (0.85x)</option>
                  <option value="medium" ${!user?.handSize || user?.handSize === "medium" ? "selected" : ""}>Medium (1.00x)</option>
                  <option value="large" ${user?.handSize === "large" ? "selected" : ""}>Large (1.18x)</option>
                </select>
              </div>
              <div class="field">
                <label for="g-fill">Fill Level</label>
                <select id="g-fill" name="fillLevel">
                  <option value="scant">Scant (0.75x)</option>
                  <option value="level" selected>Level (1.00x)</option>
                  <option value="heaped">Heaped (1.28x)</option>
                </select>
              </div>
              <div class="field">
                <label for="g-utensil">Utensil Calibration (optional)</label>
                <select id="g-utensil" name="utensil">
                  <option value="">Default gesture volume</option>
                  <option value="small_steel_vati">Small Maharashtrian Steel Vati (110 ml)</option>
                  <option value="standard_katori">Standard Steel Katori (150 ml)</option>
                  <option value="serving_ladle">Steel Serving Ladle / Pali (50 ml)</option>
                  <option value="tea_spoon">Tea Spoon (5 ml)</option>
                </select>
              </div>
              <div class="field">
                <label for="g-qual">Evidence Quality</label>
                <select id="g-qual" name="evidenceQuality">
                  <option value="high">High (verified household vessel)</option>
                  <option value="medium" selected>Medium (typical manual input)</option>
                  <option value="low">Low (rough estimate)</option>
                </select>
              </div>
              <div class="field">
                <label for="g-ref-qty">Reference Anchor Qty (optional)</label>
                <input id="g-ref-qty" name="refQty" type="number" step="1" placeholder="e.g. 70 (grams for 1 vati)" />
              </div>
              <div class="field">
                <label for="g-ref-label">Reference Label</label>
                <input id="g-ref-label" name="refLabel" placeholder="Aaji's small steel vati" />
              </div>
            </div>
            <button class="btn btn-primary" type="submit">Estimate Quantity &amp; Uncertainty</button>
          </form>

          <section class="card stack">
            <h3>Estimation Result</h3>
            ${!result ? `
              <div class="empty-state">
                <p class="muted">Select a gesture and ingredient on the left to compute calibrated gram/ml bounds and provenance explanation.</p>
              </div>
            ` : `
              <div class="row">
                ${provenanceBadge(result.provenance?.provenanceClass || "user_entered")}
                <span class="badge">${result.visuallyDetected ? "Client Landmarks" : "Manual Entry (Not Visually Detected)"}</span>
                <span class="badge ${result.lowConfidence ? "badge-danger" : "badge-green"}">
                  Confidence: ${Math.round((result.confidence || 0.7) * 100)}% (${esc(result.confidenceBand || "medium")})
                </span>
              </div>

              <div class="card card-flagship">
                <div class="eyebrow">Calibrated Estimate</div>
                <div style="font-family:var(--font-serif);font-size:2.3rem;font-weight:700;line-height:1.1">
                  ${esc(result.estimatedQuantity)} <span style="font-size:1.25rem">${esc(result.unit)}</span>
                </div>
                <p class="mono muted" style="margin:0.35rem 0 0">
                  Uncertainty Range (±${esc(result.uncertaintyRange?.spreadPct)}%):
                  <strong>${esc(result.uncertaintyRange?.min)} – ${esc(result.uncertaintyRange?.max)} ${esc(result.uncertaintyRange?.unit)}</strong>
                </p>
                <div class="range-bar" aria-label="Uncertainty range bar">
                  <div class="range-band" style="left:20%;right:20%"></div>
                  <div class="range-point" style="left:50%"></div>
                </div>
                <div class="row-between mono muted" style="font-size:0.78rem">
                  <span>Min: ${esc(result.uncertaintyRange?.min)}${esc(result.unit)}</span>
                  <span>Est: ${esc(result.estimatedQuantity)}${esc(result.unit)}</span>
                  <span>Max: ${esc(result.uncertaintyRange?.max)}${esc(result.unit)}</span>
                </div>
              </div>

              <div class="grid-3">
                <div class="card" style="padding:0.75rem"><span class="muted">Grams</span><div class="mono"><strong>${esc(result.estimate?.grams?.estimated)} g</strong></div></div>
                <div class="card" style="padding:0.75rem"><span class="muted">Volume</span><div class="mono"><strong>${esc(result.estimate?.milliliters?.estimated)} ml</strong></div></div>
                <div class="card" style="padding:0.75rem"><span class="muted">Spoons</span><div class="mono"><strong>${esc(result.estimate?.teaspoons)} tsp</strong></div></div>
              </div>

              <div>
                <h4>How this was calculated</h4>
                <ul style="margin:0.35rem 0 0 1.2rem;font-size:0.88rem">
                  ${(result.explanation || []).map((line) => `<li>${esc(line)}</li>`).join("")}
                </ul>
              </div>
            `}
          </section>
        </div>
      </section>
    `;

    container.querySelectorAll("[data-pick-gesture]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedGesture = btn.dataset.pickGesture;
        draw();
      });
    });

    container.querySelector("#gesture-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      errorMsg = "";
      const fd = new FormData(e.target);
      const ingredient = String(fd.get("ingredient") || "poha").trim();
      const count = Number(fd.get("count")) || 1;
      const handSize = String(fd.get("handSize") || "medium");
      const fillLevel = String(fd.get("fillLevel") || "level");
      const utensil = String(fd.get("utensil") || "") || undefined;
      const evidenceQuality = String(fd.get("evidenceQuality") || "medium");
      const refQty = fd.get("refQty") ? Number(fd.get("refQty")) : null;
      const refLabel = String(fd.get("refLabel") || "").trim();

      if (store.isDemoMode()) {
        const gSpec = QUICK_GESTURES.find((g) => g.id === selectedGesture) || QUICK_GESTURES[0];
        const dens = DEMO_DENSITY[ingredient.toLowerCase()] || 0.75;
        const fillM = fillLevel === "heaped" ? 1.28 : fillLevel === "scant" ? 0.75 : 1;
        const ml = gSpec.ml * count * fillM;
        const g = refQty ? refQty * count * fillM : Number((ml * dens).toFixed(1));
        const spread = refQty ? 0.1 : evidenceQuality === "low" ? 0.35 : 0.2;
        result = {
          visuallyDetected: false,
          provenance: { provenanceClass: "user_entered", inputSource: "manual_entry", evidenceQuality },
          estimatedQuantity: Number(g.toFixed(1)),
          unit: "g",
          uncertaintyRange: { min: Number((g * (1 - spread)).toFixed(1)), max: Number((g * (1 + spread)).toFixed(1)), unit: "g", spreadPct: Math.round(spread * 100) },
          estimate: { grams: { estimated: Number(g.toFixed(1)) }, milliliters: { estimated: Number(ml.toFixed(1)) }, teaspoons: Number((ml / 5).toFixed(1)) },
          confidence: Number((0.92 - spread).toFixed(2)),
          confidenceBand: spread <= 0.15 ? "high" : spread <= 0.25 ? "medium" : "low",
          lowConfidence: spread > 0.3,
          explanation: [`Demo physics calculation for ${count} ${selectedGesture} of ${ingredient} (density ${dens} g/ml).`, "Manually supplied input — not visually detected."]
        };
        draw();
        return;
      }

      try {
        const body = {
          gesture: selectedGesture,
          ingredient,
          count,
          handSize,
          fillLevel,
          ...(utensil ? { utensil } : {}),
          inputSource: "manual_entry",
          evidenceQuality,
          ...(refQty ? { referenceMeasurement: { quantity: refQty, unit: "g", ...(refLabel ? { label: refLabel } : {}) } } : {})
        };
        result = await api.estimateGesture(body);
        draw();
      } catch (err) {
        errorMsg = err.message;
        showToast(err.message, "error");
        draw();
      }
    });
  }

  draw();
}
