import { esc, fmtDuration, heatBadge, renderEmpty, renderErrorBox, renderLoading, showToast } from "../ui/dom.mjs";
import { renderDishVisual } from "../ui/artwork.mjs";
import { iconSvg } from "../ui/icons.mjs";

export function recipeProvenanceBadge(kind) {
  if (kind === "user_confirmed") return `<span class="badge badge-green">User Confirmed</span>`;
  if (kind === "visually_observed") return `<span class="badge badge-saffron">Visually Observed</span>`;
  if (kind === "estimated") return `<span class="badge">Estimated</span>`;
  if (kind === "user_supplied") return `<span class="badge badge-terracotta">User Supplied</span>`;
  return "";
}

function renderEvidenceRefPills(refs = []) {
  if (!Array.isArray(refs) || refs.length === 0) return "";
  return refs.slice(0, 4).map((r) =>
    `<span class="badge mono" title="${esc(r.frameId || "")}">${esc(r.timestampFormatted || `${r.timestampSec}s`)}${r.frameId ? ` · ${esc(String(r.frameId).slice(0, 10))}` : ""}</span>`
  ).join("");
}

export async function renderRecipeLibraryView({ container, store, api }) {
  const initialQuery = store.consumePendingRecipeSearch?.() || "";
  const filters = { q: initialQuery, ingredient: "", cuisine: "", dishType: "", scope: store.isAuthenticated() ? "mine" : "public" };
  let activeCollection = "all"; // "all" | "favorites" | "family" | "quick" | "video" | "recent"
  let rawItems = [];
  let errorMsg = "";

  function applyCollectionFilter(list) {
    const favs = new Set(store.getFavoriteRecipeIds?.() || []);
    if (activeCollection === "favorites") return list.filter((r) => favs.has(r.recipeId));
    if (activeCollection === "family") return list.filter((r) => Boolean(r.lineage) || String(r.cuisine || "").toLowerCase().includes("maharashtrian"));
    if (activeCollection === "quick") {
      return list.filter((r) => {
        const total = (Number(r.prepTimeMin) || 0) + (Number(r.cookTimeMin) || 0);
        return total > 0 && total <= 25;
      });
    }
    if (activeCollection === "video") return list.filter((r) => Boolean(r.sourceVideo?.mediaId));
    if (activeCollection === "recent") {
      return [...list].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    }
    return list;
  }

  function renderGrid() {
    const favIds = new Set(store.getFavoriteRecipeIds?.() || []);
    const items = applyCollectionFilter(rawItems);
    const collections = [
      { id: "all", label: `All (${rawItems.length})` },
      { id: "favorites", label: `Favorites (${rawItems.filter((r) => favIds.has(r.recipeId)).length})` },
      { id: "family", label: "Family Heirloom" },
      { id: "quick", label: "Quick Weekday" },
      { id: "video", label: "Video-Backed" },
      { id: "recent", label: "Recently Added" }
    ];

    container.innerHTML = `
      <section class="stack" id="visual-cookbook">
        <div class="row-between">
          <div>
            <span class="eyebrow">Visual Cookbook</span>
            <h1>Family Recipes &amp; Sensory Guides</h1>
            <p class="muted" style="margin:0">Collect family dishes, save favorites, and preserve sensory measurements.</p>
          </div>
          <a href="#/recipes/new" class="btn btn-primary">+ Create Recipe</a>
        </div>

        <form id="recipe-filter-form" class="card stack" style="gap:0.85rem">
          <div class="feed-search-bar">
            ${iconSvg("search", 18)}
            <input id="f-q" name="q" type="search" value="${esc(filters.q)}" placeholder="Search recipe title, family lineage, or notes (e.g. Poha, Pithla, Pune)..." />
            <button class="btn btn-primary btn-sm" type="submit">Search</button>
          </div>
          <div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
            <div class="field">
              <label for="f-ing">Ingredient</label>
              <input id="f-ing" name="ingredient" value="${esc(filters.ingredient)}" placeholder="e.g. besan, poha, hing" />
            </div>
            <div class="field">
              <label for="f-dish">Dish Type</label>
              <select id="f-dish" name="dishType">
                <option value="">All Dish Types</option>
                ${["dal", "curry", "dry_sabzi", "rice", "bread", "chutney", "snack", "sweet"].map((d) =>
                  `<option value="${d}" ${filters.dishType === d ? "selected" : ""}>${d.replace("_", " ")}</option>`
                ).join("")}
              </select>
            </div>
            <div class="field">
              <label for="f-scope">Library Scope</label>
              <select id="f-scope" name="scope">
                ${store.isAuthenticated() ? `<option value="mine" ${filters.scope === "mine" ? "selected" : ""}>My Recipes</option>` : ""}
                <option value="public" ${filters.scope === "public" ? "selected" : ""}>Public Community Recipes</option>
              </select>
            </div>
          </div>
          <div class="row-between">
            <div class="row" role="group" aria-label="Recipe collections">
              ${collections.map((col) => `
                <button type="button" class="chip-btn ${activeCollection === col.id ? "active" : ""}" data-collection="${esc(col.id)}">${esc(col.label)}</button>
              `).join("")}
            </div>
            <button id="btn-reset-filters" class="btn btn-ghost btn-sm" type="button">Reset Filters</button>
          </div>
        </form>

        ${errorMsg ? renderErrorBox(errorMsg) : ""}

        ${items.length === 0 && !errorMsg
          ? renderEmpty(
              activeCollection === "favorites" ? "No favorite recipes yet" : "No matching recipes found",
              activeCollection === "favorites"
                ? "Tap the heart icon on any recipe card to keep it in your Favorites collection."
                : "Try broadening your filters or capture a new family recipe.",
              `<a href="#/recipes/new" class="btn btn-primary">+ Create Recipe</a>`
            )
          : `
            <div class="cookbook-grid">
              ${items.map((r) => {
                const isFav = favIds.has(r.recipeId);
                const totalMin = (Number(r.prepTimeMin) || 0) + (Number(r.cookTimeMin) || 0);
                return `
                  <article class="cookbook-card">
                    <div class="cookbook-media">
                      ${renderDishVisual({ imageUrl: r.imageUrl || r.coverImageUrl, dishType: r.dishType, title: r.title })}
                      <button type="button" class="fav-btn ${isFav ? "active" : ""}" data-fav-recipe="${esc(r.recipeId)}" aria-label="${isFav ? "Remove from favorites" : "Save to favorites"}">
                        ${iconSvg(isFav ? "heartFilled" : "heart", 16)}
                      </button>
                    </div>
                    <div class="cookbook-body">
                      <div class="row" style="gap:0.35rem">
                        <span class="badge badge-saffron">${esc(r.cuisine || "Indian")}</span>
                        <span class="badge">${esc(r.dishType || "curry")}</span>
                        ${totalMin > 0 ? `<span class="badge">${iconSvg("clock", 12)} ${esc(totalMin)} min</span>` : ""}
                        ${r.difficulty ? `<span class="badge">${esc(r.difficulty)}</span>` : ""}
                        ${r.sourceVideo?.mediaId ? `<span class="badge badge-green">Video-Backed</span>` : ""}
                      </div>
                      <h3 style="margin:0"><a href="#/recipes/${esc(r.recipeId)}">${esc(r.title)}</a></h3>
                      <p class="muted" style="font-size:0.85rem;margin:0">${esc(r.description || r.lineage || "")}</p>
                      <div class="row-between" style="margin-top:auto;padding-top:0.45rem;border-top:1px solid var(--border)">
                        <a href="#/recipes/${esc(r.recipeId)}" class="btn btn-secondary btn-sm">Open Recipe</a>
                        <a href="#/recipes/${esc(r.recipeId)}/edit" class="muted" style="font-size:0.82rem;font-weight:600">Edit</a>
                      </div>
                    </div>
                  </article>
                `;
              }).join("")}
            </div>
          `}
      </section>
    `;

    container.querySelector("#recipe-filter-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      filters.q = String(fd.get("q") || "").trim();
      filters.ingredient = String(fd.get("ingredient") || "").trim();
      filters.dishType = String(fd.get("dishType") || "");
      filters.scope = String(fd.get("scope") || "public");
      loadAndDraw();
    });

    container.querySelector("#btn-reset-filters")?.addEventListener("click", () => {
      filters.q = "";
      filters.ingredient = "";
      filters.dishType = "";
      activeCollection = "all";
      loadAndDraw();
    });

    container.querySelectorAll("[data-collection]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeCollection = btn.dataset.collection;
        renderGrid();
      });
    });

    container.querySelectorAll("[data-fav-recipe]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const added = store.toggleFavoriteRecipe?.(btn.dataset.favRecipe);
        showToast(added ? "Added to Favorites." : "Removed from Favorites.", "info");
        renderGrid();
      });
    });
  }

  async function loadAndDraw() {
    container.innerHTML = renderLoading("Opening your recipe notebook...");
    rawItems = [];
    errorMsg = "";

    if (store.isDemoMode()) {
      rawItems = store.getState().demo.recipes.filter((r) => {
        if (filters.q && !`${r.title} ${r.description} ${r.lineage}`.toLowerCase().includes(filters.q.toLowerCase())) return false;
        if (filters.ingredient && !r.ingredients.some((i) => i.name.toLowerCase().includes(filters.ingredient.toLowerCase()))) return false;
        if (filters.cuisine && r.cuisine.toLowerCase() !== filters.cuisine.toLowerCase()) return false;
        if (filters.dishType && r.dishType !== filters.dishType) return false;
        return true;
      });
    } else {
      try {
        const res = await api.listRecipes(filters);
        rawItems = res.items || [];
      } catch (err) {
        errorMsg = err.message;
      }
    }
    renderGrid();
  }

  await loadAndDraw();
}

export async function renderRecipeDetailView({ container, store, api, params, navigate }) {
  const recipeId = params.recipeId;
  container.innerHTML = renderLoading("Opening family recipe...");

  let recipe = null;
  let twinResult = null;
  let errorMsg = "";

  async function loadRecipe(servings = null) {
    if (store.isDemoMode()) {
      const base = store.getState().demo.recipes.find((r) => r.recipeId === recipeId);
      if (!base) {
        errorMsg = "Demo recipe not found.";
        return;
      }
      if (servings && servings !== base.servings) {
        const factor = servings / base.servings;
        recipe = {
          ...base,
          servings,
          scaleFactor: Number(factor.toFixed(2)),
          ingredients: base.ingredients.map((i) => ({
            ...i,
            quantity: i.quantity !== null ? Number((i.quantity * factor).toFixed(2)) : null,
            scaledNote: (i.familyMeasurement || i.andaazUnit) ? `Preserve "${i.familyMeasurement || i.andaazUnit}" (~${factor.toFixed(1)}x)` : undefined
          }))
        };
      } else {
        recipe = base;
      }
    } else {
      try {
        recipe = servings ? await api.scaleRecipe(recipeId, servings) : await api.getRecipe(recipeId);
      } catch (err) {
        errorMsg = err.message;
      }
    }
  }

  await loadRecipe();
  if (recipe?.recipeId) {
    store.recordViewedRecipe?.(recipe.recipeId);
  }

  function draw() {
    if (errorMsg || !recipe) {
      container.innerHTML = `${renderErrorBox(errorMsg || "Recipe not found.")}<p style="margin-top:1rem"><a href="#/recipes" class="btn btn-secondary">&larr; Back to Library</a></p>`;
      return;
    }

    const user = store.getActiveUser();
    const isOwner = user && recipe.userId === user.userId;
    const isFav = store.isFavoriteRecipe?.(recipe.recipeId);

    container.innerHTML = `
      <section class="stack">
        <div class="row-between">
          <a href="#/recipes" class="muted">&larr; Recipe Library</a>
          <div class="row">
            <button id="btn-toggle-detail-fav" class="btn btn-secondary btn-sm" type="button">
              ${iconSvg(isFav ? "heartFilled" : "heart", 15)} ${isFav ? "Saved" : "Favorite"}
            </button>
            <button id="btn-start-session" class="btn btn-primary" type="button">Start Cooking Session</button>
            <button id="btn-adapt-twin" class="btn btn-green btn-sm" type="button">Adapt with Cooking Twin</button>
            <button id="btn-predict-twin" class="btn btn-secondary btn-sm" type="button">Predict Risks</button>
            ${isOwner ? `<a href="#/recipes/${esc(recipe.recipeId)}/edit" class="btn btn-secondary btn-sm">Edit</a>` : ""}
            ${isOwner ? `<button id="btn-delete-recipe" class="btn btn-danger btn-sm" type="button">Delete</button>` : ""}
          </div>
        </div>

        <article class="featured-dish-card">
          <div class="stack">
            <div class="row">
              <span class="badge badge-saffron">${esc(recipe.cuisine)}</span>
              <span class="badge">${esc(recipe.dishType)}</span>
              ${recipe.difficulty ? `<span class="badge">${esc(recipe.difficulty)}</span>` : ""}
              ${recipe.lineage ? `<span class="badge badge-terracotta">${esc(recipe.lineage)}</span>` : ""}
              ${recipe.sourceVideo?.mediaId ? `<span class="badge badge-green">Video-Backed</span>` : ""}
            </div>
            <h1>${esc(recipe.title)}</h1>
            <p class="lead">${esc(recipe.description)}</p>
            <div class="row muted" style="font-size:0.88rem">
              ${recipe.prepTimeMin ? `<span>Prep: <strong>${esc(recipe.prepTimeMin)} min</strong></span> &middot;` : ""}
              ${recipe.cookTimeMin ? `<span>Cook: <strong>${esc(recipe.cookTimeMin)} min</strong></span> &middot;` : ""}
              <span>Servings: <strong>${esc(recipe.servings)}</strong></span>
            </div>
          </div>
          <div class="featured-dish-media">${renderDishVisual({ imageUrl: recipe.imageUrl || recipe.coverImageUrl, dishType: recipe.dishType, title: recipe.title })}</div>
        </article>

        ${recipe.sourceVideo?.mediaId ? `
          <section class="card stack" style="background:var(--bg-warm-tint)" id="video-evidence-provenance">
            <div class="row-between" style="flex-wrap:wrap;gap:0.5rem">
              <div>
                <span class="eyebrow">Video Evidence &amp; Provenance</span>
                <h3 style="margin:0.15rem 0 0">Assembled from Confirmed Cooking Video Observations</h3>
              </div>
              <div class="row">
                <span class="badge badge-green">✓ ${esc(recipe.sourceVideo.confirmedCount || 0)} confirmed</span>
                <span class="badge badge-saffron">✎ ${esc(recipe.sourceVideo.correctedCount || 0)} corrected</span>
                <span class="badge badge-danger">✕ ${esc(recipe.sourceVideo.rejectedExcludedCount || 0)} rejected excluded</span>
              </div>
            </div>
            <p class="muted" style="margin:0;font-size:0.86rem">
              <strong>Source Video:</strong> <span class="mono">${esc(recipe.sourceVideo.fileName || recipe.sourceVideo.mediaId)}</span>
              ${recipe.sourceVideo.modelVersion || recipe.sourceVideo.modelId ? ` &middot; <strong>AI Vision:</strong> <span class="mono">${esc(recipe.sourceVideo.modelVersion || recipe.sourceVideo.modelId)}</span>` : ""}
              &middot; <strong>Rule Assembler:</strong> <span class="mono">${esc(recipe.sourceVideo.generatedByRule || "recipe_draft_assembler_v1")}</span>
            </p>
            ${(recipe.sourceVideo.confirmedUtensils || []).length > 0 ? `
              <div class="row">
                <span class="muted" style="font-size:0.82rem">Confirmed Utensils:</span>
                ${recipe.sourceVideo.confirmedUtensils.map((u) => `<span class="badge badge-saffron">${esc(u)}</span>`).join("")}
              </div>
            ` : ""}
          </section>
        ` : ""}

        ${twinResult ? `
          <section class="card card-flagship stack">
            <div class="row-between">
              <h3>Personal Cooking Twin — ${esc(twinResult.kind)}</h3>
              <span class="badge badge-terracotta">Deterministic Rules (aiModelUsed: false)</span>
            </div>
            ${twinResult.kind === "Adaptation" ? `
              <p class="muted">Adapted for <strong>${esc(twinResult.data.archetype)}</strong> &middot; Predicted cook time: <strong>${fmtDuration(twinResult.data.predictedTotalCookSec)}</strong></p>
              ${(twinResult.data.adaptations || []).length > 0 ? `
                <ul>${twinResult.data.adaptations.map((a) => `<li><strong>${esc(a.ingredient)}</strong> (${esc(a.multiplier)}x): ${esc(a.reason)}</li>`).join("")}</ul>
              ` : `<p class="muted">Your Cooking DNA is already closely aligned—no ingredient adjustments needed.</p>`}
            ` : `
              <p><strong>Success Likelihood:</strong> ${Math.round((twinResult.data.predictedSuccessProbability || 0.75) * 100)}% &middot; <strong>Advice:</strong> ${esc(twinResult.data.twinAdvice)}</p>
              ${(twinResult.data.risks || []).map((rk) => `<div class="alert alert-warn"><strong>${esc(rk.area)} (${esc(rk.severity)}):</strong> ${esc(rk.reason)}</div>`).join("")}
            `}
          </section>
        ` : ""}

        <div class="grid-2" style="align-items:start">
          <section class="card stack">
            <div class="row-between">
              <h2>Ingredients &amp; Family Cues</h2>
              <div class="row">
                <span class="muted" style="font-size:0.8rem">Scale:</span>
                ${[2, 4, 6, 8].map((n) => `
                  <button type="button" class="btn btn-sm ${recipe.servings === n ? "btn-primary" : "btn-secondary"}" data-scale="${n}">${n}</button>
                `).join("")}
              </div>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Ingredient</th><th>Metric</th><th>Family / Andaaz Cue</th></tr></thead>
                <tbody>
                  ${(recipe.ingredients || []).map((i) => `
                    <tr>
                      <td>
                        <strong>${esc(i.name)}</strong>
                        ${i.provenance ? `<div class="row" style="margin-top:0.25rem">${recipeProvenanceBadge(i.provenance)}${renderEvidenceRefPills(i.evidenceRefs)}</div>` : ""}
                      </td>
                      <td class="mono">
                        ${i.quantity !== null && i.quantity !== undefined ? `${esc(i.quantity)} ${esc(i.unit || "")}` : "By taste"}
                        ${i.quantitySource ? `<div style="margin-top:0.25rem">${recipeProvenanceBadge(i.quantitySource)}${i.quantityConfidence ? ` <span class="badge">qty conf: ${esc(i.quantityConfidence)}</span>` : ""}</div>` : ""}
                        ${i.quantityEstimateLabel && i.quantity === null ? `<div class="field-hint">${esc(i.quantityEstimateLabel)}</div>` : ""}
                      </td>
                      <td>
                        ${i.familyMeasurement ? `<span class="badge badge-terracotta">${esc(i.familyMeasurement)}</span>` : ""}
                        ${i.andaazUnit ? `<span class="badge badge-saffron">${esc(i.andaazUnit)}</span>` : ""}
                        ${i.scaledNote ? `<div class="field-hint">${esc(i.scaledNote)}</div>` : ""}
                      </td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </section>

          <section class="card stack">
            <h2>Sensory Stages</h2>
            ${(recipe.stages || []).map((st) => `
              <div class="card" style="background:var(--bg-warm-tint)">
                <div class="row-between">
                  <h4>${esc(st.order)}. ${esc(st.name)}</h4>
                  <div class="row">
                    ${heatBadge(st.heatLevel)}
                    <span class="badge">${fmtDuration(st.expectedDurationSec)}</span>
                  </div>
                </div>
                <p style="margin:0.45rem 0">${esc(st.instruction)}</p>
                ${(st.provenance || (st.evidenceRefs && st.evidenceRefs.length)) ? `<div class="row" style="margin-bottom:0.35rem">${recipeProvenanceBadge(st.provenance)}${renderEvidenceRefPills(st.evidenceRefs)}</div>` : ""}
                ${(st.sensoryCues || []).length > 0 ? `<div class="row">${st.sensoryCues.map((c) => `<span class="badge badge-green">${esc(c)}</span>`).join("")}</div>` : ""}
                ${st.dadiTip ? `<p class="field-hint" style="margin-top:0.5rem"><strong>Dadi Tip:</strong> ${esc(st.dadiTip)}</p>` : ""}
              </div>
            `).join("")}
          </section>
        </div>
      </section>
    `;

    container.querySelectorAll("[data-scale]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await loadRecipe(Number(btn.dataset.scale));
        draw();
      });
    });

    container.querySelector("#btn-start-session")?.addEventListener("click", async () => {
      if (store.isDemoMode()) {
        const sid = `demo_ses_${Date.now()}`;
        store.getState().demo.sessions.unshift({
          sessionId: sid,
          recipeId: recipe.recipeId,
          title: recipe.title,
          cuisine: recipe.cuisine,
          dishType: recipe.dishType,
          servings: recipe.servings,
          status: "active",
          startedAt: new Date().toISOString(),
          expectedDurationSec: recipe.stages.reduce((s, st) => s + (st.expectedDurationSec || 180), 0),
          stages: recipe.stages.map((st, idx) => ({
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
        showToast("Demo cooking session started!", "success");
        navigate(`#/sessions/${sid}`);
        return;
      }
      try {
        const ses = await api.startSession({ recipeId: recipe.recipeId, servings: recipe.servings });
        showToast("Cooking session started!", "success");
        navigate(`#/sessions/${ses.sessionId}`);
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#btn-toggle-detail-fav")?.addEventListener("click", () => {
      const added = store.toggleFavoriteRecipe?.(recipe.recipeId);
      showToast(added ? "Saved to Favorites." : "Removed from Favorites.", "info");
      draw();
    });

    container.querySelector("#btn-adapt-twin")?.addEventListener("click", async () => {
      if (store.isDemoMode()) {
        twinResult = {
          kind: "Adaptation",
          data: {
            archetype: store.getState().demo.cookingDna.archetype,
            predictedTotalCookSec: 710,
            adaptations: [{ ingredient: "Garlic-green chili thecha", multiplier: 1.18, reason: "Boosted for your spice tolerance (72/100)" }]
          }
        };
        draw();
        return;
      }
      try {
        const data = await api.adaptRecipe({ recipeId: recipe.recipeId, servings: recipe.servings });
        twinResult = { kind: "Adaptation", data };
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#btn-predict-twin")?.addEventListener("click", async () => {
      if (store.isDemoMode()) {
        twinResult = {
          kind: "Risk Prediction",
          data: {
            predictedSuccessProbability: 0.85,
            twinAdvice: "Watch out for rushed besan simmer; wait for kaccha_pan_nikalna.",
            risks: [{ area: "raw_besan_risk", severity: "medium", reason: "Ensure covered sim flame for at least 7 minutes." }]
          }
        };
        draw();
        return;
      }
      try {
        const data = await api.predictRecipe({ recipeId: recipe.recipeId });
        twinResult = { kind: "Risk Prediction", data };
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#btn-delete-recipe")?.addEventListener("click", async () => {
      if (store.isDemoMode()) {
        const demo = store.getState().demo;
        demo.recipes = demo.recipes.filter((r) => r.recipeId !== recipe.recipeId);
        showToast("Demo recipe deleted.", "info");
        navigate("#/recipes");
        return;
      }
      try {
        await api.deleteRecipe(recipe.recipeId);
        showToast("Recipe deleted.", "success");
        navigate("#/recipes");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  draw();
}

export async function renderRecipeEditorView({ container, store, api, params, navigate }) {
  const isEdit = Boolean(params?.recipeId);
  let existing = null;
  let videoDraft = !isEdit ? store.getPendingRecipeDraft?.() || null : null;

  if (isEdit) {
    if (store.isDemoMode()) {
      existing = store.getState().demo.recipes.find((r) => r.recipeId === params.recipeId) || null;
    } else {
      try {
        existing = await api.getRecipe(params.recipeId);
      } catch (err) {
        container.innerHTML = renderErrorBox(err.message);
        return;
      }
    }
  } else if (videoDraft) {
    existing = {
      title: videoDraft.title || "",
      description: videoDraft.description || "",
      cuisine: videoDraft.cuisine || "Indian",
      lineage: "",
      dishType: videoDraft.dishType || "other",
      difficulty: videoDraft.difficulty || "medium",
      servings: videoDraft.servings || 2,
      prepTimeMin: videoDraft.prepTimeMin ?? 10,
      cookTimeMin: videoDraft.cookTimeMin ?? 15,
      visibility: videoDraft.visibility || "public",
      tags: videoDraft.tags || ["video-backed"],
      sourceVideo: videoDraft.sourceVideo || null
    };
  }

  let ingredients = existing?.ingredients
    ? structuredClone(existing.ingredients)
    : videoDraft?.ingredients?.length
      ? structuredClone(videoDraft.ingredients).map((i) => ({
          ...i,
          quantityEstimateLabel: i.quantityEstimate?.label || ""
        }))
      : [{ name: "", quantity: 100, unit: "g", andaazUnit: "1 mutthi", familyMeasurement: "", provenance: "user_supplied", quantitySource: "user_supplied" }];

  let stages = existing?.stages
    ? structuredClone(existing.stages)
    : videoDraft?.stages?.length
      ? structuredClone(videoDraft.stages)
      : [{ name: "Fodni / Tempering", instruction: "Splutter mustard seeds and hing in warm oil", expectedDurationSec: 180, heatLevel: "medium", sensoryCues: ["mustard_splutter"], dadiTip: "", provenance: "user_supplied" }];

  function draw(errorMsg = "") {
    container.innerHTML = `
      <section class="stack" style="max-width:920px;margin:0 auto">
        <div class="row-between">
          <div>
            <span class="eyebrow">${isEdit ? "Edit Family Recipe" : videoDraft ? "Video-Backed Recipe Review" : "New Family Recipe"}</span>
            <h1>${isEdit ? esc(existing?.title || "Edit Recipe") : videoDraft ? "Review &amp; Save Video Recipe Draft" : "Preserve a Family Recipe"}</h1>
          </div>
          <div class="row">
            ${videoDraft ? `<button id="btn-clear-draft" class="btn btn-secondary btn-sm" type="button">Discard Video Draft</button>` : ""}
            <a href="#/recipes" class="btn btn-secondary btn-sm">Cancel</a>
          </div>
        </div>

        ${videoDraft ? `
          <section class="card card-flagship stack" id="video-draft-banner">
            <div class="row-between" style="flex-wrap:wrap;gap:0.5rem">
              <div>
                <span class="eyebrow">Evidence Provenance &amp; Honesty</span>
                <h3 style="margin:0.15rem 0 0">Assembled from Confirmed Video Observations</h3>
              </div>
              <div class="row">
                <span class="badge badge-green">✓ ${esc(videoDraft.provenanceBreakdown?.humanVerification?.confirmedCount || 0)} confirmed</span>
                <span class="badge badge-saffron">✎ ${esc(videoDraft.provenanceBreakdown?.humanVerification?.correctedCount || 0)} corrected</span>
                <span class="badge badge-danger">✕ ${esc(videoDraft.provenanceBreakdown?.humanVerification?.rejectedExcludedCount || 0)} rejected excluded</span>
                <span class="badge">${esc(videoDraft.provenanceBreakdown?.humanVerification?.unverifiedExcludedCount || 0)} unverified excluded</span>
              </div>
            </div>
            <p class="muted" style="margin:0;font-size:0.84rem">
              <strong>AI Vision:</strong> <span class="mono">${esc(videoDraft.provenanceBreakdown?.aiVisionModel?.modelVersion || videoDraft.provenanceBreakdown?.aiVisionModel?.modelId || "qwen3.5:2b")}</span> (detected frames) &middot;
              <strong>Rule Assembler:</strong> <span class="mono">recipe_draft_assembler_v1</span> (grouped confirmed evidence — never invented quantities or steps).
            </p>
            ${(videoDraft.utensils || []).length > 0 ? `
              <div class="row">
                <span class="muted" style="font-size:0.82rem">Confirmed Utensils:</span>
                ${videoDraft.utensils.map((u) => `<span class="badge badge-saffron">${esc(u.name)}</span>`).join("")}
              </div>
            ` : ""}
            ${(videoDraft.missingInformation || []).length > 0 ? `
              <div class="alert alert-warn stack" style="gap:0.35rem" id="missing-info-prompts">
                <strong>Information Needed From You Before Saving:</strong>
                <ul style="margin:0;padding-left:1.2rem;font-size:0.84rem">
                  ${videoDraft.missingInformation.map((m) => `<li>${esc(m.message)}</li>`).join("")}
                </ul>
              </div>
            ` : ""}
          </section>
        ` : ""}

        <div id="rcp-err">${errorMsg ? renderErrorBox(errorMsg) : ""}</div>

        <form id="recipe-editor-form" class="card stack" novalidate>
          <div class="form-grid">
            <div class="field full">
              <label for="r-title">Recipe Title *</label>
              <input id="r-title" name="title" required value="${esc(existing?.title || "")}" placeholder="e.g. Aaji's Kanda Poha" />
            </div>
            <div class="field full">
              <label for="r-desc">Story / Description</label>
              <textarea id="r-desc" name="description" placeholder="What makes your family's version special?">${esc(existing?.description || "")}</textarea>
            </div>
            <div class="field">
              <label for="r-cuisine">Cuisine / Region</label>
              <input id="r-cuisine" name="cuisine" value="${esc(existing?.cuisine || "Maharashtrian")}" />
            </div>
            <div class="field">
              <label for="r-lineage">Family Lineage</label>
              <input id="r-lineage" name="lineage" value="${esc(existing?.lineage || "")}" placeholder="e.g. Sadashiv Peth Pune" />
            </div>
            <div class="field">
              <label for="r-dish">Dish Type</label>
              <select id="r-dish" name="dishType">
                ${["dal", "curry", "dry_sabzi", "rice", "bread", "chutney", "snack", "sweet", "other"].map((d) =>
                  `<option value="${d}" ${(existing?.dishType || "curry") === d ? "selected" : ""}>${d}</option>`
                ).join("")}
              </select>
            </div>
            <div class="field">
              <label for="r-diff">Difficulty</label>
              <select id="r-diff" name="difficulty">
                ${["easy", "medium", "hard"].map((d) =>
                  `<option value="${d}" ${(existing?.difficulty || "medium") === d ? "selected" : ""}>${d}</option>`
                ).join("")}
              </select>
            </div>
            <div class="field">
              <label for="r-servings">Servings</label>
              <input id="r-servings" name="servings" type="number" min="1" max="50" value="${esc(existing?.servings || 2)}" />
            </div>
            <div class="field">
              <label for="r-vis">Visibility</label>
              <select id="r-vis" name="visibility">
                <option value="public" ${(existing?.visibility || "public") === "public" ? "selected" : ""}>Public (shareable)</option>
                <option value="private" ${existing?.visibility === "private" ? "selected" : ""}>Private (family only)</option>
              </select>
            </div>
          </div>

          <div class="row-between" style="margin-top:0.5rem">
            <h3>Ingredients &amp; Family Measurements</h3>
            <button id="add-ing" class="btn btn-secondary btn-sm" type="button">+ Add Ingredient</button>
          </div>
          <div id="ing-list" class="stack">
            ${ingredients.map((ing, idx) => `
              <div class="card form-grid" style="background:var(--bg-warm-tint)">
                <div class="field full">
                  <div class="row-between" style="flex-wrap:wrap;gap:0.4rem">
                    <div class="row">
                      ${recipeProvenanceBadge(ing.provenance || (videoDraft ? "user_supplied" : ""))}
                      ${ing.quantitySource ? recipeProvenanceBadge(ing.quantitySource) : ""}
                      ${ing.quantityConfidence ? `<span class="badge">qty conf: ${esc(ing.quantityConfidence)}</span>` : ""}
                      ${renderEvidenceRefPills(ing.evidenceRefs)}
                    </div>
                    ${ingredients.length > 1 ? `<button type="button" class="btn btn-danger btn-sm" data-rm-ing="${idx}">Remove</button>` : ""}
                  </div>
                  ${ing.quantityEstimate?.note && ing.quantity === null ? `<div class="field-hint">${esc(ing.quantityEstimate.label)} — ${esc(ing.quantityEstimate.note)}</div>` : ""}
                </div>
                <div class="field">
                  <label>Ingredient Name *</label>
                  <input data-ing="${idx}" data-key="name" value="${esc(ing.name || "")}" placeholder="e.g. Thick Poha" required />
                </div>
                <div class="field">
                  <label>Metric Quantity &amp; Unit (optional — leave blank for 'By taste')</label>
                  <div class="row">
                    <input style="width:90px" type="number" step="0.25" data-ing="${idx}" data-key="quantity" value="${ing.quantity ?? ""}" placeholder="By taste" />
                    <input style="flex:1" data-ing="${idx}" data-key="unit" value="${esc(ing.unit || "")}" placeholder="g / ml / tsp" />
                  </div>
                </div>
                <div class="field">
                  <label>Andaaz Unit (Gesture)</label>
                  <input data-ing="${idx}" data-key="andaazUnit" value="${esc(ing.andaazUnit || "")}" placeholder="e.g. 2 mutthi / 1 chutki" />
                </div>
                <div class="field">
                  <label>Family Measurement</label>
                  <input data-ing="${idx}" data-key="familyMeasurement" value="${esc(ing.familyMeasurement || "")}" placeholder="e.g. 2 heaped steel vati" />
                </div>
              </div>
            `).join("")}
          </div>

          <div class="row-between" style="margin-top:0.5rem">
            <h3>Cooking Stages &amp; Sensory Cues</h3>
            <button id="add-stg" class="btn btn-secondary btn-sm" type="button">+ Add Stage</button>
          </div>
          <div id="stg-list" class="stack">
            ${stages.map((st, idx) => `
              <div class="card form-grid" style="background:var(--bg-warm-tint)">
                ${(st.provenance || (st.evidenceRefs && st.evidenceRefs.length)) ? `
                  <div class="field full">
                    <div class="row">
                      ${recipeProvenanceBadge(st.provenance)}
                      ${st.heatProvenance === "estimated" ? `<span class="badge">Heat &amp; duration: Estimated</span>` : ""}
                      ${renderEvidenceRefPills(st.evidenceRefs)}
                    </div>
                  </div>
                ` : ""}
                <div class="field">
                  <label>Stage ${idx + 1} Name *</label>
                  <input data-stg="${idx}" data-key="name" value="${esc(st.name || "")}" required />
                </div>
                <div class="field">
                  <label>Heat Level &amp; Expected Seconds</label>
                  <div class="row">
                    <select data-stg="${idx}" data-key="heatLevel">
                      ${["off", "sim", "low", "medium", "medium_high", "high"].map((h) =>
                        `<option value="${h}" ${(st.heatLevel || "medium") === h ? "selected" : ""}>${h}</option>`
                      ).join("")}
                    </select>
                    <input style="width:110px" type="number" min="10" data-stg="${idx}" data-key="expectedDurationSec" value="${esc(st.expectedDurationSec || 180)}" />
                  </div>
                </div>
                <div class="field full">
                  <label>Instruction *</label>
                  <textarea data-stg="${idx}" data-key="instruction">${esc(st.instruction || "")}</textarea>
                </div>
                <div class="field">
                  <label>Sensory Cues (comma-separated)</label>
                  <input data-stg="${idx}" data-key="sensoryCues" value="${esc((st.sensoryCues || []).join(", "))}" placeholder="mustard_splutter, oil_separation" />
                </div>
                <div class="field">
                  <label>Dadi Tip</label>
                  <input data-stg="${idx}" data-key="dadiTip" value="${esc(st.dadiTip || "")}" placeholder="Practical kitchen wisdom..." />
                </div>
              </div>
            `).join("")}
          </div>

          <div class="row-between" style="margin-top:0.75rem">
            <a href="#/recipes" class="btn btn-secondary">Back</a>
            <button class="btn btn-primary" type="submit">${isEdit ? "Save Recipe Changes" : "Publish Family Recipe"}</button>
          </div>
        </form>
      </section>
    `;

    const syncInputs = () => {
      container.querySelectorAll("[data-ing]").forEach((el) => {
        const idx = Number(el.dataset.ing);
        const key = el.dataset.key;
        const nextVal = key === "quantity" ? (el.value === "" ? null : Number(el.value)) : el.value;
        if (key === "quantity" && nextVal !== null && nextVal !== ingredients[idx].quantity) {
          ingredients[idx].quantitySource = "user_supplied";
          ingredients[idx].quantityConfidence = "high";
        }
        if ((key === "andaazUnit" || key === "familyMeasurement") && String(nextVal || "").trim() && nextVal !== ingredients[idx][key]) {
          ingredients[idx].quantitySource = "user_supplied";
        }
        ingredients[idx][key] = nextVal;
      });
      container.querySelectorAll("[data-stg]").forEach((el) => {
        const idx = Number(el.dataset.stg);
        const key = el.dataset.key;
        if (key === "sensoryCues") {
          stages[idx][key] = el.value.split(",").map((s) => s.trim()).filter(Boolean);
        } else if (key === "expectedDurationSec") {
          stages[idx][key] = Number(el.value) || 180;
        } else {
          stages[idx][key] = el.value;
        }
      });
    };

    container.querySelector("#btn-clear-draft")?.addEventListener("click", () => {
      store.clearPendingRecipeDraft?.();
      videoDraft = null;
      existing = null;
      ingredients = [{ name: "", quantity: 100, unit: "g", andaazUnit: "1 mutthi", familyMeasurement: "", provenance: "user_supplied", quantitySource: "user_supplied" }];
      stages = [{ name: "Fodni / Tempering", instruction: "Splutter mustard seeds and hing in warm oil", expectedDurationSec: 180, heatLevel: "medium", sensoryCues: ["mustard_splutter"], dadiTip: "", provenance: "user_supplied" }];
      draw();
    });

    container.querySelector("#add-ing")?.addEventListener("click", () => {
      syncInputs();
      ingredients.push({ name: "", quantity: null, unit: "", andaazUnit: "", familyMeasurement: "", provenance: "user_supplied", quantitySource: "user_supplied", quantityConfidence: "none" });
      draw();
    });

    container.querySelectorAll("[data-rm-ing]").forEach((btn) => {
      btn.addEventListener("click", () => {
        syncInputs();
        ingredients.splice(Number(btn.dataset.rmIng), 1);
        draw();
      });
    });

    container.querySelector("#add-stg")?.addEventListener("click", () => {
      syncInputs();
      stages.push({ name: "", instruction: "", expectedDurationSec: 180, heatLevel: "medium", sensoryCues: [], dadiTip: "", provenance: "user_supplied" });
      draw();
    });

    container.querySelector("#recipe-editor-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      syncInputs();
      const fd = new FormData(e.target);
      const cleanIngs = ingredients
        .filter((i) => String(i.name || "").trim().length > 0)
        .map((i) => ({
          name: String(i.name).trim(),
          quantity: i.quantity ?? null,
          unit: i.unit || undefined,
          andaazUnit: i.andaazUnit || undefined,
          familyMeasurement: i.familyMeasurement || undefined,
          notes: i.notes || undefined,
          category: i.category || "other",
          ...(i.provenance ? { provenance: i.provenance } : {}),
          ...(i.quantitySource ? { quantitySource: i.quantitySource } : {}),
          ...(i.quantityConfidence ? { quantityConfidence: i.quantityConfidence } : {}),
          ...(i.quantityEstimateLabel ? { quantityEstimateLabel: i.quantityEstimateLabel } : {}),
          ...(Array.isArray(i.evidenceRefs) && i.evidenceRefs.length ? { evidenceRefs: i.evidenceRefs } : {})
        }));
      const cleanStages = stages
        .filter((s) => String(s.name || "").trim().length > 0 && String(s.instruction || "").trim().length > 0)
        .map((s) => ({
          name: String(s.name).trim(),
          instruction: String(s.instruction).trim(),
          expectedDurationSec: Number(s.expectedDurationSec) || 180,
          heatLevel: s.heatLevel || "medium",
          sensoryCues: Array.isArray(s.sensoryCues) ? s.sensoryCues : [],
          dadiTip: s.dadiTip || undefined,
          ...(s.provenance ? { provenance: s.provenance } : {}),
          ...(Array.isArray(s.evidenceRefs) && s.evidenceRefs.length ? { evidenceRefs: s.evidenceRefs } : {})
        }));

      const payload = {
        title: String(fd.get("title") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        cuisine: String(fd.get("cuisine") || "Indian").trim(),
        lineage: String(fd.get("lineage") || "").trim() || undefined,
        dishType: String(fd.get("dishType") || "curry"),
        difficulty: String(fd.get("difficulty") || "medium"),
        servings: Number(fd.get("servings")) || 2,
        visibility: String(fd.get("visibility") || "public"),
        ...(existing?.tags ? { tags: existing.tags } : {}),
        ...(existing?.sourceVideo ? { sourceVideo: existing.sourceVideo } : {}),
        ingredients: cleanIngs,
        stages: cleanStages
      };

      if (payload.title.length < 2 || cleanIngs.length === 0 || cleanStages.length === 0) {
        draw("Recipe requires a title (2+ chars), at least one named ingredient, and at least one stage.");
        return;
      }

      if (store.isDemoMode()) {
        const demo = store.getState().demo;
        if (isEdit && existing) {
          Object.assign(existing, payload);
          showToast("Demo recipe updated!", "success");
          navigate(`#/recipes/${existing.recipeId}`);
        } else {
          const id = `demo_rcp_${Date.now()}`;
          demo.recipes.unshift({ recipeId: id, userId: demo.user.userId, prepTimeMin: 10, cookTimeMin: 20, ...payload });
          store.clearPendingRecipeDraft?.();
          showToast("Demo recipe created!", "success");
          navigate(`#/recipes/${id}`);
        }
        return;
      }

      try {
        const saved = isEdit
          ? await api.updateRecipe(params.recipeId, payload)
          : await api.createRecipe(payload);
        store.clearPendingRecipeDraft?.();
        showToast(isEdit ? "Recipe updated!" : "Family recipe saved!", "success");
        navigate(`#/recipes/${saved.recipeId}`);
      } catch (err) {
        draw(err.message);
      }
    });
  }

  draw();
}
