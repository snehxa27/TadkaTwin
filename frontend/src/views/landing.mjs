import { heroKitchenVisual, renderDishVisual } from "../ui/artwork.mjs";
import { iconSvg } from "../ui/icons.mjs";

const HERITAGE_SHOWCASE = [
  {
    id: "poha",
    category: "Pune Breakfast",
    title: "Aaji's Kanda Poha",
    dishType: "snack",
    photo: "./assets/dishes/kanda-poha.jpg",
    cue: "2 heaped steel vati thick poha, crisp roasted peanuts, curry-leaf fodni, and a 2-minute covered sim steam.",
    meta: "12 min · Colander Rinse",
    href: "#/twin",
    cta: "Compare in Cooking Twin"
  },
  {
    id: "pithla",
    category: "Comfort Classic",
    title: "Zanzanit Maharashtrian Pithla",
    dishType: "curry",
    photo: "./assets/dishes/maharashtrian-pithla.jpg",
    cue: "Velvety besan curry slow-simmered on low flame until raw aroma gives way to roasted garlic-chili fodni.",
    meta: "20 min · Sim Flame",
    href: "#/recipes",
    cta: "Explore in Cookbook"
  },
  {
    id: "bhakri",
    category: "Iron Tawa Craft",
    title: "Tavyachi Jowar Bhakri",
    dishType: "bread",
    photo: "./assets/dishes/jowar-bhakri.jpg",
    cue: "Hand-patted jwari peeth glazed on a seasoned iron tawa, flipped at the matte cue, and served with coarse thecha.",
    meta: "15 min · High Flame",
    href: "#/recipes",
    cta: "Explore in Cookbook"
  }
];

export function renderLandingView({ container, store, navigate }) {
  const isAuthed = store.isAuthenticated();

  container.innerHTML = `
    <section class="hero editorial-hero">
      <div class="stack" style="gap:1.1rem">
        <span class="eyebrow">Maharashtrian &amp; Indian Family Cooking Intelligence</span>
        <h1>Recipes tell you what to cook.<br/>Andaaz Se teaches you how your family cooks.</h1>
        <p class="lead">
          Preserve Aaji's <em>mutthi bhar</em>, <em>ek vati</em>, and <em>tel chhodna</em> cues.
          Compare family techniques in Cooking Twin and keep generational instinct alive in your kitchen.
        </p>

        <form id="landing-search-form" role="search" aria-label="Search family recipes" style="max-width:480px">
          <div class="feed-search-bar">
            ${iconSvg("search", 18)}
            <input name="q" type="search" placeholder="Search Poha, Pithla, Bhakri, fodni..." autocomplete="off" />
            <button class="btn btn-primary btn-sm" type="submit">Explore</button>
          </div>
        </form>

        <div class="row" style="margin-top:0.25rem">
          ${isAuthed
            ? `<a href="#/home" class="btn btn-primary">Open Home Kitchen &rarr;</a>`
            : `<a href="#/auth" class="btn btn-primary">Sign In / Get Started</a>`
          }
          <a href="#/twin" class="btn btn-secondary">${iconSvg("twin", 16)} Explore Cooking Twin</a>
          <button id="btn-try-demo" class="btn btn-ghost" type="button">Explore Sample Kitchen</button>
        </div>
      </div>

      <div class="hero-art editorial-hero-frame">
        ${heroKitchenVisual()}
        <div class="hero-caption-overlay">
          <span class="eyebrow" style="margin:0;color:var(--accent-secondary)">Live Sensory Heritage</span>
          <strong>Cast-Iron Fodni &amp; Brass Masala Dabba</strong>
        </div>
      </div>
    </section>

    <section class="stack editorial-section" id="maharashtrian-heritage-showcase">
      <div class="row-between" style="align-items:flex-end">
        <div>
          <span class="eyebrow">Visual Cookbook</span>
          <h2 style="margin:0">Maharashtrian Heritage Showcase</h2>
          <p class="muted" style="margin:0.25rem 0 0">Authentic everyday dishes shaped by heat, timing, and family instinct.</p>
        </div>
        <a href="#/recipes" class="editorial-link">Browse All Recipes &rarr;</a>
      </div>

      <div class="heritage-grid">
        ${HERITAGE_SHOWCASE.map((dish) => `
          <article class="editorial-dish-card">
            <a href="${dish.href}" class="editorial-dish-media" aria-label="${dish.title}">
              ${renderDishVisual({ imageUrl: dish.photo, dishType: dish.dishType, title: dish.title, alt: dish.title })}
              <span class="editorial-dish-scrim" aria-hidden="true"></span>
              <span class="editorial-dish-label">${dish.category}</span>
            </a>
            <div class="editorial-dish-body">
              <div class="row-between" style="gap:0.4rem">
                <h3 style="margin:0">${dish.title}</h3>
              </div>
              <p class="muted" style="margin:0;font-size:0.88rem">${dish.cue}</p>
              <div class="row-between editorial-dish-footer">
                <span class="field-hint">${dish.meta}</span>
                <a href="${dish.href}" class="editorial-link">${dish.cta} &rarr;</a>
              </div>
            </div>
          </article>
        `).join("")}
      </div>
    </section>

    <section class="card card-flagship stack" style="margin-top:0.5rem">
      <div class="card-header">
        <div>
          <span class="eyebrow">Flagship Feature</span>
          <h2>The Personal Cooking Twin</h2>
          <p class="muted" style="max-width:58ch;margin:0">
            See how two cooks prepare the same dish—side-by-side stages, utensils, heat preferences,
            and transparent evidence showing what matches, what differs, and what remains uncertain.
          </p>
        </div>
        <a href="#/twin" class="btn btn-primary">Open Cooking Twin &rarr;</a>
      </div>
      <div class="grid-3">
        <div class="card">
          <span class="badge badge-terracotta">Timing &amp; Sequence</span>
          <h3 style="margin-top:0.55rem">Pacing &amp; Patience</h3>
          <p class="muted" style="margin:0">Highlights rushed <em>bhunna</em>, stage order changes, and skipped steaming steps.</p>
        </div>
        <div class="card">
          <span class="badge badge-green">Sensory Cues</span>
          <h3 style="margin-top:0.55rem">Tel Chhodna &amp; Aroma</h3>
          <p class="muted" style="margin:0">Tracks visual &amp; aroma milestones like <em>mustard splutter</em> and <em>kaccha pan</em>.</p>
        </div>
        <div class="card">
          <span class="badge badge-saffron">Honest Evidence</span>
          <h3 style="margin-top:0.55rem">Zero Fabricated Claims</h3>
          <p class="muted" style="margin:0">Distinguishes confirmed observations from uncertain visual estimates and missing evidence.</p>
        </div>
      </div>
    </section>
  `;

  container.querySelector("#btn-try-demo")?.addEventListener("click", () => {
    store.enterDemoMode();
    navigate("#/home");
  });

  container.querySelector("#landing-search-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = String(new FormData(e.target).get("q") || "").trim();
    store.setPendingRecipeSearch?.(q);
    navigate("#/recipes");
  });
}
