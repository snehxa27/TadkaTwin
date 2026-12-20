import { esc, fmtDuration, renderErrorBox, renderLoading, showToast, statusBadge } from "../ui/dom.mjs";
import { renderDishVisual } from "../ui/artwork.mjs";
import { iconSvg } from "../ui/icons.mjs";

const FAMILY_STORIES = [
  {
    id: "story_aaji_poha",
    initials: "AA",
    cook: "Aaji",
    label: "Kanda Poha",
    tag: "Morning Ritual",
    note: "Rinse thick poha in a colander and rest 5 minutes before fodni so every grain stays separate and airy.",
    ctaLabel: "Open in Cooking Twin",
    ctaHref: "#/twin"
  },
  {
    id: "story_sneha_steam",
    initials: "SN",
    cook: "Sneha",
    label: "2-Min Steam",
    tag: "Technique Note",
    note: "Covering the kadhai on sim flame for two minutes transforms dry poha into soft, fragrant breakfast.",
    ctaLabel: "Compare Aaji vs. Sneha",
    ctaHref: "#/twin"
  },
  {
    id: "story_pithla_sim",
    initials: "SP",
    cook: "Sadashiv Peth",
    label: "Sim Pithla",
    tag: "Heirloom Cue",
    note: "Wait for the raw besan aroma (kaccha pan) to vanish on low flame before turning off the stove.",
    ctaLabel: "Browse Recipes",
    ctaHref: "#/recipes"
  },
  {
    id: "story_bhakri_tawa",
    initials: "JT",
    cook: "Iron Tawa",
    label: "Jowar Bhakri",
    tag: "Hand Craft",
    note: "Glaze the top of the bhakri with cool water and flip only when the sheen turns matte.",
    ctaLabel: "Start Cooking",
    ctaHref: "#/sessions"
  },
  {
    id: "story_video_capture",
    initials: "VC",
    cook: "Capture",
    label: "Record a Cook",
    tag: "Family Archive",
    note: "Upload a short cooking clip under Cook Now to preserve your family's movements and frame-linked cues.",
    ctaLabel: "Upload Video",
    ctaHref: "#/media/video"
  }
];

const MAHARASHTRIAN_DISCOVERY = [
  { title: "Kanda Poha", dishType: "snack", region: "Pune Breakfast", cue: "Colander rinse & covered sim steam", query: "Poha" },
  { title: "Zanzanit Pithla", dishType: "curry", region: "Comfort Classic", cue: "Slow besan whisk on sim flame", query: "Pithla" },
  { title: "Jowar Bhakri", dishType: "bread", region: "Iron Tawa", cue: "Water glaze & matte flip cue", query: "Bhakri" },
  { title: "Varan Bhaat & Toop", dishType: "dal", region: "Everyday Soul", cue: "Gentle hing-jeera fodni", query: "Varan" },
  { title: "Bharli Vangi", dishType: "sabzi", region: "Seasonal Favorite", cue: "Roasted peanut-godamasala stuffing", query: "Sabzi" }
];

const SEASONAL_PICKS = [
  { title: "Winter Jowar Bhakri & Thecha", dishType: "bread", season: "Cool Evenings", note: "Warming millet flatbread paired with stone-crushed green chili garlic thecha.", query: "Bhakri" },
  { title: "Steaming Besan Pithla", dishType: "curry", season: "Monsoon & Winter", note: "Quick pantry comfort thickened patiently on sim flame.", query: "Pithla" },
  { title: "Ukadiche Modak", dishType: "sweet", season: "Festive Kitchen", note: "Delicate steamed rice-flour dumplings filled with jaggery and fresh coconut.", query: "Modak" }
];

const FAMILY_MEMORIES = [
  { quote: "Do not measure poha by a scale — two heaped steel vatis and a gentle colander rinse tell you everything.", attribution: "Aaji's Sunday Morning Kitchen · Pune" },
  { quote: "The nose knows before the clock: wait until mustard seeds stop popping and raw besan aroma turns nutty.", attribution: "Family Sensory Note · Andaaz Se Archive" }
];

const SEARCH_SUGGESTIONS = ["Poha", "Pithla", "Bhakri", "Besan", "Maharashtrian"];

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning in the kitchen";
  if (hour < 17) return "Warm afternoon cooking";
  return "Cozy evening kitchen";
}

// Personalized Home Kitchen Feed (#/home):
// Combines greeting, search, family stories, featured dish, active cooking session,
// Cooking Twin highlight, Recent Recipes, recently viewed, Maharashtrian & seasonal discovery, and memories.
export async function renderDashboardView({ container, store, api, navigate }) {
  const user = store.getActiveUser();
  container.innerHTML = renderLoading("Opening your kitchen...");

  let recipes = [];
  let publicRecipes = [];
  let sessions = [];
  let twinSummary = null;
  let errorMsg = "";
  let activeStoryId = null;

  if (store.isDemoMode()) {
    const demo = store.getState().demo;
    recipes = demo.recipes;
    publicRecipes = demo.recipes;
    sessions = demo.sessions;
    twinSummary = {
      archetype: demo.cookingDna.archetype,
      readiness: "calibrated",
      completedSessions: demo.cookingDna.stats.completedSessions,
      publishedReferencePatterns: demo.referencePatterns.length
    };
  } else {
    try {
      const [rcpRes, pubRes, sesRes, twinRes] = await Promise.all([
        api.listRecipes({ scope: "mine", limit: 12 }),
        api.listRecipes({ scope: "public", limit: 6 }).catch(() => ({ items: [] })),
        api.listSessions({ limit: 8 }),
        api.getTwinSummary()
      ]);
      recipes = rcpRes.items || [];
      publicRecipes = pubRes.items || [];
      sessions = sesRes.items || [];
      twinSummary = twinRes;
    } catch (err) {
      errorMsg = err.message;
    }
  }

  const allKnownRecipes = [...recipes, ...publicRecipes.filter((p) => !recipes.some((r) => r.recipeId === p.recipeId))];
  const activeSession = sessions.find((s) => s.status === "active" || s.status === "paused");
  const featuredRecipe = recipes[0] || publicRecipes[0] || null;

  function draw() {
    const viewedIds = store.getRecentlyViewedRecipeIds?.() || [];
    const recentlyViewed = viewedIds
      .map((id) => allKnownRecipes.find((r) => r.recipeId === id))
      .filter(Boolean)
      .slice(0, 4);
    const activeStory = FAMILY_STORIES.find((s) => s.id === activeStoryId) || null;

    container.innerHTML = `
      <section class="stack" id="home-kitchen-feed">
        <div class="row-between" style="align-items:flex-end">
          <div>
            <span class="eyebrow">${esc(getTimeGreeting())}</span>
            <h1 style="margin-bottom:0.2rem">Namaste, ${esc(user?.name || "Cook")}</h1>
            <p class="muted" style="margin:0">${esc(user?.kitchenRegion || "Your family kitchen")} &middot; What are we cooking today?</p>
          </div>
          <div class="row">
            <a href="#/twin" class="btn btn-secondary">${iconSvg("twin", 16)} Cooking Twin</a>
            <a href="#/sessions" class="btn btn-primary">${iconSvg("flame", 16)} Start Cooking</a>
          </div>
        </div>

        <form id="home-search-form" role="search" aria-label="Search family recipes">
          <div class="feed-search-bar">
            ${iconSvg("search", 18)}
            <input id="home-search-input" name="q" type="search" placeholder="Search family recipes, ingredients, or cues (e.g. Poha, besan, Pune)..." autocomplete="off" />
            <button class="btn btn-primary btn-sm" type="submit">Search</button>
          </div>
          <div class="search-suggestions" aria-label="Quick search suggestions">
            ${SEARCH_SUGGESTIONS.map((term) => `
              <button type="button" class="chip-btn" data-home-suggest="${esc(term)}">${esc(term)}</button>
            `).join("")}
          </div>
        </form>

        ${errorMsg ? renderErrorBox(errorMsg, "Ensure your backend is running or adjust connection in Profile & Settings.") : ""}

        <section class="stack" style="gap:0.65rem" aria-label="Family cooking stories">
          <div class="row-between">
            <h2 style="margin:0;font-size:1.15rem">Family Cooking Stories</h2>
            <span class="field-hint">Tap a story to read the kitchen cue</span>
          </div>
          <div class="story-rail">
            ${FAMILY_STORIES.map((st) => `
              <button type="button" class="story-card" data-story-id="${esc(st.id)}" aria-expanded="${activeStoryId === st.id ? "true" : "false"}">
                <span class="story-ring">
                  <span class="story-avatar">${esc(st.initials)}</span>
                </span>
                <span class="story-title">${esc(st.label)}</span>
                <span class="story-sub">${esc(st.cook)}</span>
              </button>
            `).join("")}
          </div>
          ${activeStory ? `
            <article class="card card-warm row-between" id="home-story-preview" style="padding:1rem 1.2rem">
              <div class="stack" style="gap:0.25rem;max-width:60ch">
                <div class="row" style="gap:0.45rem">
                  <span class="badge badge-terracotta">${esc(activeStory.cook)}</span>
                  <span class="badge badge-saffron">${esc(activeStory.tag)}</span>
                </div>
                <strong style="font-size:1rem">${esc(activeStory.label)}</strong>
                <p class="muted" style="margin:0">${esc(activeStory.note)}</p>
              </div>
              <div class="row">
                <a href="${esc(activeStory.ctaHref)}" class="btn btn-primary btn-sm">${esc(activeStory.ctaLabel)} &rarr;</a>
                <button type="button" id="btn-close-story" class="btn btn-ghost btn-sm">Close</button>
              </div>
            </article>
          ` : ""}
        </section>

        <article class="featured-dish-card" id="home-featured-dish">
          <div class="stack" style="gap:0.65rem">
            <div class="row" style="gap:0.45rem">
              <span class="eyebrow" style="margin:0">Featured Dish of the Day</span>
              <span class="badge badge-saffron">${esc(featuredRecipe?.cuisine || "Maharashtrian")}</span>
            </div>
            <h2 style="margin:0;font-size:clamp(1.45rem,2.4vw,1.95rem)">${esc(featuredRecipe?.title || "Aaji's Maharashtrian Kanda Poha")}</h2>
            <p class="muted" style="margin:0;max-width:52ch">
              ${esc(featuredRecipe?.description || "Light, airy flattened rice where a gentle colander rinse, crisp peanuts, and a 2-minute covered sim steam create signature family texture.")}
            </p>
            <div class="row" style="font-size:0.84rem">
              ${featuredRecipe?.cookTimeMin ? `<span class="badge">${iconSvg("clock", 13)} ${esc((featuredRecipe.prepTimeMin || 0) + featuredRecipe.cookTimeMin)} min</span>` : `<span class="badge">${iconSvg("clock", 13)} 12 min</span>`}
              ${featuredRecipe?.difficulty ? `<span class="badge">${esc(featuredRecipe.difficulty)}</span>` : ""}
              <span class="badge badge-green">${esc(featuredRecipe?.servings || 2)} servings</span>
            </div>
            <div class="row" style="margin-top:0.25rem">
              ${featuredRecipe
                ? `<a href="#/recipes/${esc(featuredRecipe.recipeId)}" class="btn btn-primary">Open Recipe &rarr;</a>`
                : `<a href="#/twin" class="btn btn-primary">Explore in Cooking Twin &rarr;</a>`
              }
              <a href="#/twin" class="btn btn-secondary">Compare Cooking Styles</a>
            </div>
          </div>
          <div class="featured-dish-media">
            ${renderDishVisual({ imageUrl: featuredRecipe?.imageUrl || featuredRecipe?.coverImageUrl, dishType: featuredRecipe?.dishType || "snack", title: featuredRecipe?.title || "Kanda Poha" })}
          </div>
        </article>

        <div class="grid-2">
          <article class="card card-warm stack">
            <div class="row-between">
              <span class="eyebrow" style="margin:0">Active Cooking Session</span>
              ${activeSession ? statusBadge(activeSession.status) : `<span class="badge">Ready</span>`}
            </div>
            ${activeSession ? `
              <h3 style="margin:0">${esc(activeSession.title)}</h3>
              <p class="muted" style="margin:0">
                ${esc(activeSession.servings)} servings &middot; Expected ${fmtDuration(activeSession.expectedDurationSec)}
              </p>
              <div class="row">
                <a href="#/sessions/${esc(activeSession.sessionId)}" class="btn btn-primary btn-sm">Continue Cooking &rarr;</a>
                <a href="#/sessions/${esc(activeSession.sessionId)}/stages" class="btn btn-secondary btn-sm">Stage Tracker</a>
              </div>
            ` : `
              <h3 style="margin:0">Continue Cooking</h3>
              <p class="muted" style="margin:0">No active pan on the stove right now. Start a guided session or upload a cooking clip.</p>
              <div class="row">
                <a href="#/sessions" class="btn btn-primary btn-sm">Go to Cook Now &rarr;</a>
                <a href="#/media/video" class="btn btn-secondary btn-sm">${iconSvg("video", 14)} Upload Video</a>
              </div>
            `}
          </article>

          <article class="card card-flagship stack">
            <div class="row-between">
              <span class="eyebrow" style="margin:0">Cooking Twin</span>
              <span class="badge badge-green">${esc(twinSummary?.readiness || "learning")}</span>
            </div>
            <h3 style="margin:0">${esc(twinSummary?.archetype || "Personal Cooking Twin")}</h3>
            <p class="muted" style="margin:0">
              ${esc(twinSummary?.completedSessions || 0)} completed cook(s) &middot;
              ${esc(twinSummary?.publishedReferencePatterns || 0)} saved reference pattern(s)
            </p>
            <div class="row">
              <a href="#/twin" class="btn btn-primary btn-sm">Open Cooking Twin &rarr;</a>
              <a href="#/cooking-dna" class="btn btn-secondary btn-sm">Cooking DNA</a>
            </div>
          </article>
        </div>

        <section class="stack">
          <div class="row-between">
            <div>
              <span class="eyebrow" style="margin:0">Your Cookbook</span>
              <h2 style="margin:0">Recent Recipes</h2>
            </div>
            <a href="#/recipes" class="muted" style="font-weight:600">All Recipes &rarr;</a>
          </div>
          ${recipes.length === 0 ? `
            <div class="empty-state">
              <h3>No personal recipes saved yet</h3>
              <p class="muted">Save your first family recipe or explore Maharashtrian classics below.</p>
              <a href="#/recipes/new" class="btn btn-primary btn-sm">+ Create Recipe</a>
            </div>
          ` : `
            <div class="cookbook-grid">
              ${recipes.slice(0, 3).map((r) => {
                const isFav = store.isFavoriteRecipe?.(r.recipeId);
                return `
                  <article class="cookbook-card">
                    <div class="cookbook-media">
                      ${renderDishVisual({ imageUrl: r.imageUrl || r.coverImageUrl, dishType: r.dishType, title: r.title })}
                      <button type="button" class="fav-btn ${isFav ? "active" : ""}" data-fav-id="${esc(r.recipeId)}" aria-label="${isFav ? "Remove from favorites" : "Save to favorites"}">
                        ${iconSvg(isFav ? "heartFilled" : "heart", 16)}
                      </button>
                    </div>
                    <div class="cookbook-body">
                      <div class="row" style="gap:0.35rem">
                        <span class="badge badge-saffron">${esc(r.cuisine || "Indian")}</span>
                        ${r.cookTimeMin ? `<span class="badge">${esc((r.prepTimeMin || 0) + r.cookTimeMin)} min</span>` : ""}
                        <span class="badge">${esc(r.servings || 2)} srv</span>
                      </div>
                      <h3 style="margin:0"><a href="#/recipes/${esc(r.recipeId)}">${esc(r.title)}</a></h3>
                      <p class="muted" style="font-size:0.84rem;margin:0">${esc(r.lineage || r.description || "")}</p>
                    </div>
                  </article>
                `;
              }).join("")}
            </div>
          `}
        </section>

        ${recentlyViewed.length > 0 ? `
          <section class="stack" id="home-recently-viewed">
            <h2 style="margin:0">Recently Viewed Recipes</h2>
            <div class="discovery-rail">
              ${recentlyViewed.map((r) => `
                <article class="discovery-card">
                  <div class="discovery-card-media">
                    ${renderDishVisual({ imageUrl: r.imageUrl || r.coverImageUrl, dishType: r.dishType, title: r.title })}
                  </div>
                  <div class="discovery-card-body">
                    <span class="badge badge-saffron" style="width:fit-content">${esc(r.cuisine || "Indian")}</span>
                    <h3 style="margin:0"><a href="#/recipes/${esc(r.recipeId)}">${esc(r.title)}</a></h3>
                    <p class="field-hint" style="margin:0">${esc(r.lineage || r.dishType || "")}</p>
                  </div>
                </article>
              `).join("")}
            </div>
          </section>
        ` : ""}

        <section class="stack" id="home-maharashtrian-discovery">
          <div class="row-between">
            <div>
              <span class="eyebrow" style="margin:0">Regional Inspiration</span>
              <h2 style="margin:0">Maharashtrian Food Discovery</h2>
            </div>
            <a href="#/recipes" class="muted" style="font-weight:600">Explore Library &rarr;</a>
          </div>
          <div class="discovery-rail">
            ${MAHARASHTRIAN_DISCOVERY.map((item) => `
              <article class="discovery-card">
                <div class="discovery-card-media">
                  ${renderDishVisual({ dishType: item.dishType, title: item.title })}
                </div>
                <div class="discovery-card-body">
                  <span class="badge badge-terracotta" style="width:fit-content">${esc(item.region)}</span>
                  <h3 style="margin:0">${esc(item.title)}</h3>
                  <p class="muted" style="font-size:0.83rem;margin:0">${esc(item.cue)}</p>
                  <div style="margin-top:auto;padding-top:0.35rem">
                    <button type="button" class="btn btn-secondary btn-sm" data-discover-query="${esc(item.query)}">Find in Cookbook &rarr;</button>
                  </div>
                </div>
              </article>
            `).join("")}
          </div>
        </section>

        <section class="stack" id="home-seasonal-dishes">
          <div>
            <span class="eyebrow" style="margin:0">In Season Now</span>
            <h2 style="margin:0">Seasonal &amp; Comfort Picks</h2>
          </div>
          <div class="grid-3">
            ${SEASONAL_PICKS.map((s) => `
              <article class="cookbook-card">
                <div class="cookbook-media">${renderDishVisual({ dishType: s.dishType, title: s.title })}</div>
                <div class="cookbook-body">
                  <span class="badge badge-green" style="width:fit-content">${esc(s.season)}</span>
                  <h3 style="margin:0">${esc(s.title)}</h3>
                  <p class="muted" style="font-size:0.84rem;margin:0">${esc(s.note)}</p>
                  <div style="margin-top:auto;padding-top:0.3rem">
                    <button type="button" class="btn btn-ghost btn-sm" data-discover-query="${esc(s.query)}">Explore Dish &rarr;</button>
                  </div>
                </div>
              </article>
            `).join("")}
          </div>
        </section>

        <section class="stack" id="home-family-memories">
          <div>
            <span class="eyebrow" style="margin:0">Kitchen Lineage</span>
            <h2 style="margin:0">Family Cooking Memories</h2>
          </div>
          <div class="grid-2">
            ${FAMILY_MEMORIES.map((m) => `
              <blockquote class="card card-warm stack" style="margin:0;gap:0.5rem">
                <p style="margin:0;font-family:var(--font-serif);font-size:1.06rem;line-height:1.45">&ldquo;${esc(m.quote)}&rdquo;</p>
                <footer class="field-hint">${esc(m.attribution)}</footer>
              </blockquote>
            `).join("")}
          </div>
        </section>
      </section>
    `;

    container.querySelector("#home-search-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = String(new FormData(e.target).get("q") || "").trim();
      store.setPendingRecipeSearch?.(q);
      navigate("#/recipes");
    });

    container.querySelectorAll("[data-home-suggest], [data-discover-query]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const q = btn.dataset.homeSuggest || btn.dataset.discoverQuery || "";
        store.setPendingRecipeSearch?.(q);
        navigate("#/recipes");
      });
    });

    container.querySelectorAll("[data-story-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.storyId;
        activeStoryId = activeStoryId === id ? null : id;
        draw();
      });
    });

    container.querySelector("#btn-close-story")?.addEventListener("click", () => {
      activeStoryId = null;
      draw();
    });

    container.querySelectorAll("[data-fav-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const added = store.toggleFavoriteRecipe?.(btn.dataset.favId);
        showToast(added ? "Saved to Favorites." : "Removed from Favorites.", "info");
        draw();
      });
    });
  }

  draw();
}
