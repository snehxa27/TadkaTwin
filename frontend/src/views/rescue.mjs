import { esc, renderErrorBox, renderKitchenHelpSubnav, showToast } from "../ui/dom.mjs";
import { iconSvg } from "../ui/icons.mjs";

const INGREDIENT_SUBSTITUTIONS = [
  { ingredient: "Kokum", substitute: "Tamarind pulp or fresh lemon juice", ratio: "1 tsp tamarind per 3–4 kokum petals", note: "Adds clean tang; stir lemon in off-flame to preserve brightness." },
  { ingredient: "Goda Masala", substitute: "Garam masala + roasted sesame & dry coconut pinch", ratio: "3/4 tsp garam masala + 1/4 tsp roasted coconut-sesame", note: "Restores the warm, mildly sweet Maharashtrian aroma." },
  { ingredient: "Fresh Curry Leaves", substitute: "Dried curry leaves + a pinch of hing in fodni", ratio: "2x dried leaves crumbled in warm oil", note: "Warm gently on low flame so aromatics bloom without scorching." },
  { ingredient: "Jowar Flour (Jwari Peeth)", substitute: "Bajra flour or Nachni (ragi) flour", ratio: "1:1 with warm water kneading", note: "Use warm water so gluten-free dough stays crack-free while patting." },
  { ingredient: "Fresh Buttermilk (Taak)", substitute: "Whisked plain curd + room-temperature water", ratio: "1 part curd to 2 parts water", note: "Whisk completely smooth and lower heat before adding to curries." },
  { ingredient: "Peanuts (Shengdane)", substitute: "Roasted chana dal (dalia) or chopped cashews", ratio: "1:1 roasted crisp in fodni", note: "Keeps the signature crunch in Kanda Poha and sabzis." }
];

const COOKING_QA = [
  { q: "Why did my Kanda Poha turn sticky or clumpy?", a: "Soaking poha in a bowl traps excess water. Rinse thick poha briefly in a colander, shake off water, and rest 5 minutes before folding into fodni." },
  { q: "How do I know when raw besan aroma (kaccha pan) is gone in Pithla?", a: "Simmer covered on sim flame for 7–8 minutes until the sharp raw smell turns nutty, the surface looks glossy, and faint oil separates at the rim." },
  { q: "Why do my mustard seeds taste bitter after fodni?", a: "Overheated oil scorches mustard seeds and garlic within seconds. Keep flame at medium-low, wait for clean popping, and add onions or water promptly." },
  { q: "How do I convert Aaji's mutthi or vati into approximate grams?", a: "Open Gesture-to-Quantity under Cooking Twin to calculate density-aware gram and ml ranges calibrated to your hand size or household steel vati." }
];

const DISASTERS = [
  { key: "too_salty", label: "Too Salty" },
  { key: "too_spicy", label: "Too Spicy" },
  { key: "burnt_bottom", label: "Burnt Bottom" },
  { key: "too_thick", label: "Too Thick / Clumpy" },
  { key: "too_watery", label: "Too Watery" },
  { key: "undercooked", label: "Undercooked" },
  { key: "overcooked", label: "Overcooked / Mushy" },
  { key: "curdled_yogurt", label: "Curdled Yogurt" },
  { key: "raw_masala_smell", label: "Raw Masala / Besan Smell" }
];

const PANTRY_CHIPS = ["potato", "atta", "ghee", "lemon", "besan", "curd", "cream", "peanuts", "onion", "sugar"];

export async function renderRescueView({ container, store, api }) {
  let selectedProblem = "too_thick";
  const selectedPantry = new Set(["ghee", "lemon", "besan"]);
  let diagnosis = null;
  let history = [];
  let errorMsg = "";
  let subQuery = "";

  async function loadHistory() {
    if (store.isDemoMode()) {
      history = store.getState().demo.rescueHistory;
    } else if (store.isAuthenticated()) {
      try {
        const res = await api.listRescueHistory();
        history = res.items || [];
      } catch {
        history = [];
      }
    }
  }
  await loadHistory();

  function draw() {
    container.innerHTML = `
      <section class="stack">
        <div>
          <span class="eyebrow">Kitchen Help</span>
          <h1>Recipe Rescue</h1>
          <p class="lead">Tell Andaaz Se what went wrong—get dish-specific culinary chemistry fixes ranked by what is in your pantry right now.</p>
        </div>
        ${renderKitchenHelpSubnav("rescue")}

        ${errorMsg ? renderErrorBox(errorMsg) : ""}

        <form id="rescue-form" class="card card-warm stack">
          <h3>1. What happened?</h3>
          <div class="row">
            ${DISASTERS.map((d) => `
              <button type="button" class="btn btn-sm ${selectedProblem === d.key ? "btn-primary" : "btn-secondary"}" data-disaster="${esc(d.key)}">${esc(d.label)}</button>
            `).join("")}
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="rs-dish">Dish Type</label>
              <select id="rs-dish" name="dishType">
                ${["curry", "dal", "dry_sabzi", "rice", "snack", "chutney", "sweet"].map((d) => `<option value="${d}">${d.replace("_", " ")}</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="rs-sym">Extra Symptoms (optional)</label>
              <input id="rs-sym" name="symptoms" placeholder="e.g. Pithla turned clumpy on high flame" />
            </div>
          </div>

          <div>
            <label style="font-size:0.84rem;font-weight:600;display:block;margin-bottom:0.4rem">2. Pantry Items Available Nearby</label>
            <div class="row">
              ${PANTRY_CHIPS.map((item) => `
                <button type="button" class="badge ${selectedPantry.has(item) ? "badge-green" : ""}" data-pantry="${esc(item)}">${selectedPantry.has(item) ? "✓ " : "+ "}${esc(item)}</button>
              `).join("")}
            </div>
          </div>

          <div><button class="btn btn-primary" type="submit">Diagnose &amp; Get Rescue Fixes</button></div>
        </form>

        ${diagnosis ? `
          <section class="card stack">
            <div class="row-between">
              <div>
                <span class="badge ${diagnosis.urgency === "critical" ? "badge-danger" : "badge-saffron"}">Urgency: ${esc(diagnosis.urgency)}</span>
                <h2 style="margin-top:0.35rem">${esc(diagnosis.label)}</h2>
              </div>
              ${diagnosis.rescueId ? `
                <div class="row">
                  <button class="btn btn-green btn-sm" data-fb="true" type="button">✓ Saved My Dish</button>
                  <button class="btn btn-danger btn-sm" data-fb="false" type="button">Did Not Work</button>
                </div>
              ` : ""}
            </div>

            <div class="alert alert-error"><strong>Immediate Action:</strong> ${esc(diagnosis.immediateAction)}</div>

            <div class="stack">
              ${(diagnosis.recommendedFixes || []).map((fix, idx) => `
                <article class="card" style="background:var(--bg-warm-tint)">
                  <div class="row-between">
                    <h3>${idx + 1}. ${esc(fix.title)}</h3>
                    <div class="row">
                      <span class="badge ${fix.pantryReady ? "badge-green" : "badge-saffron"}">${fix.pantryReady ? "Pantry Ready" : `Missing: ${(fix.missingPantry || []).join(", ")}`}</span>
                      <span class="badge">~${esc(fix.recoveryTimeMin)} min</span>
                    </div>
                  </div>
                  <ol style="margin:0.5rem 0 0.65rem 1.25rem">${(fix.steps || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
                  <p style="margin:0.25rem 0;font-size:0.88rem"><strong>Why it helps:</strong> ${esc(fix.whyItHelps)}</p>
                  <p class="muted" style="margin:0.2rem 0 0;font-size:0.84rem"><strong>Limitations:</strong> ${esc(fix.limitations)}</p>
                </article>
              `).join("")}
            </div>
          </section>
        ` : ""}

        ${history.length > 0 ? `
          <section class="card stack">
            <h3>Recent Rescue History</h3>
            <div class="row">
              ${history.slice(0, 6).map((h) => `
                <div class="card" style="padding:0.7rem;background:var(--bg-warm-tint)">
                  <strong>${esc(h.problemKey)}</strong> (${esc(h.dishType)})
                  <div>${h.worked === true ? `<span class="badge badge-green">Worked</span>` : h.worked === false ? `<span class="badge badge-danger">Did not work</span>` : `<span class="badge">Unrated</span>`}</div>
                </div>
              `).join("")}
            </div>
          </section>
        ` : ""}

        <section class="card stack" id="kitchen-substitutions">
          <div class="row-between" style="flex-wrap:wrap;gap:0.6rem">
            <div>
              <span class="eyebrow" style="margin:0">${iconSvg("swap", 14)} Pantry Companion</span>
              <h2 style="margin:0.1rem 0 0">Ingredient Substitutions</h2>
            </div>
            <div class="feed-search-bar" style="min-width:240px;padding:0.25rem 0.75rem">
              ${iconSvg("search", 15)}
              <input id="sub-search-input" type="search" value="${esc(subQuery)}" placeholder="Filter: kokum, goda masala, jowar..." aria-label="Filter ingredient substitutions" />
            </div>
          </div>
          <div class="companion-sub-grid">
            ${INGREDIENT_SUBSTITUTIONS.filter((s) => !subQuery || `${s.ingredient} ${s.substitute} ${s.note}`.toLowerCase().includes(subQuery.toLowerCase())).map((s) => `
              <article class="card stack" style="background:var(--bg-warm-tint);padding:1rem;gap:0.35rem">
                <div class="row-between">
                  <strong>${esc(s.ingredient)}</strong>
                  <span class="badge badge-green">Swap</span>
                </div>
                <p style="margin:0;font-size:0.88rem"><strong>Use:</strong> ${esc(s.substitute)}</p>
                <p class="field-hint" style="margin:0"><strong>Ratio:</strong> ${esc(s.ratio)}</p>
                <p class="muted" style="margin:0;font-size:0.82rem">${esc(s.note)}</p>
              </article>
            `).join("") || `<p class="muted" style="margin:0">No matching substitution found—try searching Dadi Dictionary for regional equivalents.</p>`}
          </div>
        </section>

        <section class="card stack" id="kitchen-qa">
          <div class="row-between" style="flex-wrap:wrap;gap:0.5rem">
            <div>
              <span class="eyebrow" style="margin:0">${iconSvg("help", 14)} Everyday Guidance</span>
              <h2 style="margin:0.1rem 0 0">Common Kitchen Questions</h2>
            </div>
            <div class="row">
              <a href="#/dadi-dictionary" class="btn btn-secondary btn-sm">Open Dadi Dictionary &rarr;</a>
              <a href="#/gestures" class="btn btn-ghost btn-sm">Gesture-to-Quantity &rarr;</a>
            </div>
          </div>
          <div class="stack" style="gap:0.5rem">
            ${COOKING_QA.map((item) => `
              <details class="twin-obs-card">
                <summary class="twin-obs-summary"><strong>${esc(item.q)}</strong><span class="badge">Answer</span></summary>
                <div class="twin-obs-body"><p class="muted" style="margin:0;font-size:0.88rem">${esc(item.a)}</p></div>
              </details>
            `).join("")}
          </div>
        </section>
      </section>
    `;

    container.querySelector("#sub-search-input")?.addEventListener("input", (e) => {
      subQuery = String(e.target.value || "");
      draw();
      const el = container.querySelector("#sub-search-input");
      el?.focus?.();
    });

    container.querySelectorAll("[data-disaster]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedProblem = btn.dataset.disaster;
        draw();
      });
    });

    container.querySelectorAll("[data-pantry]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = btn.dataset.pantry;
        if (selectedPantry.has(item)) selectedPantry.delete(item);
        else selectedPantry.add(item);
        draw();
      });
    });

    container.querySelector("#rescue-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      errorMsg = "";
      const fd = new FormData(e.target);
      const dishType = String(fd.get("dishType") || "curry");
      const symptoms = String(fd.get("symptoms") || "").trim();

      if (store.isDemoMode()) {
        diagnosis = {
          rescueId: `demo_rsc_${Date.now()}`,
          label: DISASTERS.find((d) => d.key === selectedProblem)?.label || selectedProblem,
          urgency: selectedProblem === "burnt_bottom" ? "critical" : "medium",
          immediateAction: selectedProblem === "burnt_bottom" ? "STOP STIRRING IMMEDIATELY! Transfer top layer to a clean pan." : "Lower flame to sim before adjusting seasoning or liquid.",
          recommendedFixes: [{
            id: "demo_fix_1",
            title: "Dish-aware recovery fix (Demo Preview)",
            pantryReady: true,
            recoveryTimeMin: 4,
            steps: ["Adjust on sim flame in small increments.", "Re-taste after 2 minutes before adding more."],
            whyItHelps: "Balances flavor/texture using standard Indian culinary chemistry without shocking aromatics.",
            limitations: "Connect to the live backend to access all 11 dish-specific rescue playbooks and persist feedback to Cooking DNA."
          }]
        };
        draw();
        return;
      }

      try {
        diagnosis = await api.diagnoseRescue({
          problem: selectedProblem,
          dishType,
          symptoms: symptoms || undefined,
          pantryItems: [...selectedPantry]
        });
        await loadHistory();
        draw();
      } catch (err) {
        errorMsg = err.message;
        draw();
      }
    });

    container.querySelectorAll("[data-fb]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const worked = btn.dataset.fb === "true";
        if (store.isDemoMode()) {
          showToast(worked ? "Marked saved in Demo Mode!" : "Feedback noted in Demo Mode.", "info");
          return;
        }
        try {
          await api.submitRescueFeedback(diagnosis.rescueId, { worked });
          showToast("Feedback saved & Cooking DNA rescue rate updated!", "success");
          await loadHistory();
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  draw();
}
