import { createAppStore } from "./state/store.mjs";
import { createApiClient } from "./api/client.mjs";
import { esc, showToast } from "./ui/dom.mjs";
import { renderLandingView } from "./views/landing.mjs";
import { renderAuthView, renderOnboardingView } from "./views/auth.mjs";
import { renderDashboardView } from "./views/dashboard.mjs";
import { renderRecipeLibraryView, renderRecipeDetailView, renderRecipeEditorView } from "./views/recipes.mjs";
import {
  renderSessionsListView,
  renderSessionWorkspaceView,
  renderStageTrackerView,
  renderEvidenceTimelineView
} from "./views/sessions.mjs";
import { renderMediaView } from "./views/media.mjs";
import { renderDadiDictionaryView } from "./views/dadi.mjs";
import { renderGesturesView } from "./views/gestures.mjs";
import { renderCookingDnaView } from "./views/dna.mjs";
import { renderCookingTwinView } from "./views/twin.mjs";
import { renderRescueView } from "./views/rescue.mjs";
import { renderSettingsView } from "./views/settings.mjs";

export const PRIMARY_NAV_SECTIONS = [
  { id: "home", label: "Home", href: "#/home" },
  { id: "my-recipes", label: "My Recipes", href: "#/recipes" },
  { id: "cook-now", label: "Cook Now", href: "#/sessions" },
  { id: "cooking-twin", label: "Cooking Twin", href: "#/twin" },
  { id: "kitchen-help", label: "Kitchen Help", href: "#/help" }
];

// Every route maps cleanly into one of the 5 primary sections (or compact profile menu).
export const FRONTEND_ROUTES = [
  { name: "landing", pattern: /^\/$/, auth: false, nav: "home", render: renderLandingView },
  { name: "auth", pattern: /^\/auth$/, auth: false, nav: "profile", render: renderAuthView },
  { name: "onboarding", pattern: /^\/onboarding$/, auth: true, nav: "profile", render: renderOnboardingView },
  { name: "home", pattern: /^\/home$/, auth: true, nav: "home", render: renderDashboardView },

  // My Recipes
  { name: "recipes-new", pattern: /^\/recipes\/new$/, auth: true, nav: "my-recipes", render: renderRecipeEditorView },
  { name: "recipes-edit", pattern: /^\/recipes\/([^/]+)\/edit$/, params: ["recipeId"], auth: true, nav: "my-recipes", render: renderRecipeEditorView },
  { name: "recipes-detail", pattern: /^\/recipes\/([^/]+)$/, params: ["recipeId"], auth: false, nav: "my-recipes", render: renderRecipeDetailView },
  { name: "recipes", pattern: /^\/recipes$/, auth: false, nav: "my-recipes", render: renderRecipeLibraryView },

  // Cook Now (Sessions, Stage Tracker, Evidence Timeline, Upload Cooking Video, Media Uploads)
  { name: "session-stages", pattern: /^\/sessions\/([^/]+)\/stages$/, params: ["sessionId"], auth: true, nav: "cook-now", render: renderStageTrackerView },
  { name: "session-timeline", pattern: /^\/sessions\/([^/]+)\/timeline$/, params: ["sessionId"], auth: true, nav: "cook-now", render: renderEvidenceTimelineView },
  { name: "session-detail", pattern: /^\/sessions\/([^/]+)$/, params: ["sessionId"], auth: true, nav: "cook-now", render: renderSessionWorkspaceView },
  { name: "sessions", pattern: /^\/sessions$/, auth: true, nav: "cook-now", render: renderSessionsListView },
  { name: "upload-video", pattern: /^\/media\/video$/, auth: true, nav: "cook-now", render: (ctx) => renderMediaView({ ...ctx, defaultKind: "video" }) },
  { name: "media", pattern: /^\/media$/, auth: true, nav: "cook-now", render: renderMediaView },

  // Cooking Twin (Personal Cooking Twin, Cooking DNA, Gesture-to-Quantity)
  { name: "twin", pattern: /^\/twin$/, auth: false, nav: "cooking-twin", render: renderCookingTwinView },
  { name: "cooking-dna", pattern: /^\/cooking-dna$/, auth: true, nav: "cooking-twin", render: renderCookingDnaView },
  { name: "gestures", pattern: /^\/gestures$/, auth: false, nav: "cooking-twin", render: renderGesturesView },

  // Kitchen Help (Recipe Rescue, Dadi Dictionary)
  { name: "kitchen-help", pattern: /^\/help$/, auth: false, nav: "kitchen-help", render: renderRescueView },
  { name: "rescue", pattern: /^\/rescue$/, auth: false, nav: "kitchen-help", render: renderRescueView },
  { name: "dadi-dictionary", pattern: /^\/dadi-dictionary$/, auth: false, nav: "kitchen-help", render: renderDadiDictionaryView },

  // Profile Menu
  { name: "settings", pattern: /^\/settings$/, auth: false, nav: "profile", render: renderSettingsView }
];

export function normalizeHashPath(hash = "#/") {
  const cleaned = String(hash || "#/").replace(/^#/, "") || "/";
  return cleaned.length > 1 && cleaned.endsWith("/") ? cleaned.slice(0, -1) : cleaned;
}

export function matchRoute(hash) {
  const path = normalizeHashPath(hash);
  for (const route of FRONTEND_ROUTES) {
    const m = route.pattern.exec(path);
    if (!m) continue;
    const params = {};
    (route.params || []).forEach((name, idx) => {
      params[name] = decodeURIComponent(m[idx + 1]);
    });
    return { route, params, path };
  }
  return { route: FRONTEND_ROUTES[0], params: {}, path: "/" };
}

export function renderProfileMenuHtml(user, isDemo) {
  if (!user) {
    return `
      <details class="profile-menu">
        <summary aria-label="Account and settings">
          <span class="profile-avatar" aria-hidden="true">?</span>
          <span>Sign In</span>
        </summary>
        <div class="profile-dropdown" role="menu">
          <a href="#/auth" role="menuitem">Sign In / Register</a>
          <a href="#/settings" role="menuitem">Backend Settings</a>
        </div>
      </details>
    `;
  }

  const initials = String(user.name || "C")
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || "")
    .join("") || "C";

  return `
    <details class="profile-menu">
      <summary aria-label="Profile and settings menu">
        <span class="profile-avatar" aria-hidden="true">${esc(initials)}</span>
        <span>${esc(user.name.split(" ")[0])}</span>
      </summary>
      <div class="profile-dropdown" role="menu">
        <div class="profile-dropdown-header">
          <strong>${esc(user.name)}</strong><br/>
          <span>${esc(isDemo ? "Demo Kitchen" : (user.email || ""))}</span>
        </div>
        <a href="#/settings" role="menuitem">Profile &amp; Settings</a>
        <a href="#/onboarding" role="menuitem">Cook Onboarding</a>
        <button id="menu-signout" type="button" class="danger-item" role="menuitem">Sign Out</button>
      </div>
    </details>
  `;
}

export function createRouteLifecycle() {
  let activeCleanup = null;
  let activeController = null;
  let renderSeq = 0;

  function disposeCurrent() {
    if (activeController) {
      try { activeController.abort(); } catch { /* ignore */ }
      activeController = null;
    }
    if (typeof activeCleanup === "function") {
      const fn = activeCleanup;
      activeCleanup = null;
      try { fn(); } catch { /* ignore */ }
    }
  }

  async function mount(renderFn) {
    disposeCurrent();
    const mySeq = ++renderSeq;
    const controller = new AbortController();
    activeController = controller;
    const cleanup = await renderFn(controller.signal);
    if (mySeq !== renderSeq) {
      if (typeof cleanup === "function") {
        try { cleanup(); } catch { /* ignore */ }
      }
      return;
    }
    if (typeof cleanup === "function") {
      activeCleanup = cleanup;
    }
  }

  return { mount, disposeCurrent };
}

export function bootApp() {
  const store = createAppStore();
  const api = createApiClient({ store });
  const lifecycle = createRouteLifecycle();

  const mainEl = document.getElementById("main-content");
  const demoBannerEl = document.getElementById("demo-banner");
  const envPillEl = document.getElementById("env-pill");
  const profileSlotEl = document.getElementById("profile-slot");

  let intendedHash = null;
  let lastChromeKey = "";

  function navigate(hash) {
    if (window.location.hash === hash) {
      renderCurrentRoute();
    } else {
      window.location.hash = hash;
    }
  }

  function closeProfileMenu() {
    profileSlotEl?.querySelector("details[open]")?.removeAttribute("open");
  }

  function updateChrome(activeNav) {
    const state = store.getState();
    const isDemo = store.isDemoMode();
    const user = store.getActiveUser();
    const chromeKey = `${activeNav}|${isDemo}|${state.backendConfig.mode}|${Boolean(state.backendHealth)}|${user?.name || ""}`;
    if (chromeKey === lastChromeKey) return;
    lastChromeKey = chromeKey;

    // Keep presentation views free of demo/technical banners while preserving settings status.
    demoBannerEl.hidden = !isDemo || activeNav === "cooking-twin" || activeNav === "home";

    envPillEl.hidden = activeNav !== "profile";
    envPillEl.className = `env-pill ${isDemo ? "demo" : state.backendHealth ? "live" : ""}`;
    envPillEl.textContent = isDemo
      ? "Preview Data"
      : state.backendConfig.mode === "aws"
        ? "AWS API"
        : "Local API";

    profileSlotEl.innerHTML = renderProfileMenuHtml(user, isDemo);
    profileSlotEl.querySelector("#menu-signout")?.addEventListener("click", () => {
      closeProfileMenu();
      store.logout();
      showToast("Signed out.", "info");
      navigate("#/");
    });

    document.querySelectorAll("[data-nav]").forEach((el) => {
      el.classList.toggle("active", el.dataset.nav === activeNav);
    });
  }

  async function renderCurrentRoute() {
    closeProfileMenu();
    const currentHash = window.location.hash || "#/";
    const { route, params } = matchRoute(currentHash);

    if (route.auth && !store.isAuthenticated()) {
      intendedHash = currentHash;
      updateChrome("profile");
      await lifecycle.mount((signal) =>
        renderAuthView({ container: mainEl, store, api, navigate, returnTo: intendedHash, signal })
      );
      return;
    }

    const targetAfterAuth = route.name === "auth" ? intendedHash : null;
    if (route.name !== "auth") intendedHash = null;

    updateChrome(route.nav);
    await lifecycle.mount((signal) =>
      route.render({ container: mainEl, store, api, params, navigate, returnTo: targetAfterAuth, signal })
    );
    mainEl?.focus({ preventScroll: true });
  }

  store.subscribe(() => {
    const currentHash = window.location.hash || "#/";
    const { route } = matchRoute(currentHash);
    if (route.auth && !store.isAuthenticated()) {
      renderCurrentRoute();
      return;
    }
    updateChrome(route.nav);
  });

  window.addEventListener("hashchange", renderCurrentRoute);
  document.addEventListener("click", (e) => {
    if (profileSlotEl && !profileSlotEl.contains(e.target)) closeProfileMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeProfileMenu();
  });
  renderCurrentRoute();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  bootApp();
}
