import { esc, renderErrorBox, showToast } from "../ui/dom.mjs";

export function renderAuthView({ container, store, api, navigate, returnTo = null }) {
  const cfg = store.getState().backendConfig;
  let activeTab = "login";

  function draw(errorMsg = "") {
    container.innerHTML = `
      <div class="grid-2" style="align-items:start">
        <section class="card card-warm stack">
          <span class="eyebrow">Welcome to Andaaz Se</span>
          <h1>Step into your family's kitchen</h1>
          <p class="lead">
            Connect to your local Andaaz Se backend or AWS API Gateway with secure JWT authentication,
            or explore our sample Maharashtrian kitchen in explicit Demo Mode.
          </p>

          <div class="card stack" style="background:#fffdf9">
            <h3>Backend Connection</h3>
            <div class="row">
              <button type="button" class="btn btn-sm ${cfg.mode === "local" ? "btn-primary" : "btn-secondary"}" data-mode="local">Local Backend</button>
              <button type="button" class="btn btn-sm ${cfg.mode === "aws" ? "btn-primary" : "btn-secondary"}" data-mode="aws">AWS API Gateway</button>
              <button type="button" class="btn btn-sm ${cfg.mode === "demo" ? "btn-green" : "btn-secondary"}" data-mode="demo">Demo Mode (Sample)</button>
            </div>
            <p class="field-hint">
              Active target: <span class="mono">${esc(store.getApiBaseUrl() || "Demo Mode (local sample data)")}</span>
              &middot; <a href="#/settings">Configure URLs</a>
            </p>
          </div>

          <div class="alert alert-info">
            <strong>Honest API Policy:</strong> Sign In and Create Account send real requests to the configured backend.
            If your backend is not running locally (<span class="mono">npm start</span>), you will see a real connection error—or choose <strong>Demo Mode</strong>.
          </div>
        </section>

        <section class="card stack">
          <div class="tabs" role="tablist">
            <button type="button" role="tab" aria-selected="${activeTab === "login"}" class="tab-btn ${activeTab === "login" ? "active" : ""}" data-tab="login">Sign In</button>
            <button type="button" role="tab" aria-selected="${activeTab === "register"}" class="tab-btn ${activeTab === "register" ? "active" : ""}" data-tab="register">Create Cook Account</button>
          </div>

          <div id="auth-error">${errorMsg ? renderErrorBox(errorMsg) : ""}</div>

          ${activeTab === "login" ? `
            <form id="login-form" class="stack" novalidate>
              <div class="field">
                <label for="login-email">Email</label>
                <input id="login-email" name="email" type="email" autocomplete="email" required placeholder="aaji@pune.in" />
              </div>
              <div class="field">
                <label for="login-password">Password</label>
                <input id="login-password" name="password" type="password" autocomplete="current-password" required minlength="8" placeholder="At least 8 characters" />
              </div>
              <button class="btn btn-primary" type="submit">Sign In to Kitchen</button>
            </form>
          ` : `
            <form id="register-form" class="stack" novalidate>
              <div class="field">
                <label for="reg-name">Your Name</label>
                <input id="reg-name" name="name" type="text" autocomplete="name" required minlength="2" placeholder="e.g. Sneha / Sunita Aaji" />
              </div>
              <div class="field">
                <label for="reg-email">Email</label>
                <input id="reg-email" name="email" type="email" autocomplete="email" required placeholder="you@familykitchen.in" />
              </div>
              <div class="field">
                <label for="reg-password">Password</label>
                <input id="reg-password" name="password" type="password" autocomplete="new-password" required minlength="8" placeholder="Minimum 8 characters" />
              </div>
              <div class="form-grid">
                <div class="field">
                  <label for="reg-region">Kitchen Region</label>
                  <input id="reg-region" name="kitchenRegion" type="text" placeholder="Pune, Maharashtra" />
                </div>
                <div class="field">
                  <label for="reg-hand">Hand Size (for Gestures)</label>
                  <select id="reg-hand" name="handSize">
                    <option value="small">Small (0.85x)</option>
                    <option value="medium" selected>Medium (1.00x)</option>
                    <option value="large">Large (1.18x)</option>
                  </select>
                </div>
              </div>
              <button class="btn btn-primary" type="submit">Create Account &amp; Start Onboarding</button>
            </form>
          `}
        </section>
      </div>
    `;

    container.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.tab;
        draw();
      });
    });

    container.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.mode;
        if (mode === "demo") {
          store.enterDemoMode();
          showToast("Switched to Demo Mode (sample Maharashtrian kitchen)", "info");
          navigate("#/home");
          return;
        }
        store.setBackendConfig({ mode });
        draw();
      });
    });

    container.querySelector("#login-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const email = String(fd.get("email") || "").trim();
      const password = String(fd.get("password") || "");
      if (!email || !password) {
        draw("Please enter both email and password.");
        return;
      }
      if (store.isDemoMode()) {
        store.setBackendConfig({ mode: "local" });
      }
      try {
        const res = await api.login({ email, password });
        store.setSession(res);
        showToast(`Welcome back, ${res.user.name}!`, "success");
        navigate(returnTo || "#/home");
      } catch (err) {
        draw(err.message);
      }
    });

    container.querySelector("#register-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const name = String(fd.get("name") || "").trim();
      const email = String(fd.get("email") || "").trim();
      const password = String(fd.get("password") || "");
      const kitchenRegion = String(fd.get("kitchenRegion") || "").trim();
      const handSize = String(fd.get("handSize") || "medium");

      if (name.length < 2 || !email.includes("@") || password.length < 8) {
        draw("Provide a name (2+ chars), valid email, and password of at least 8 characters.");
        return;
      }
      if (store.isDemoMode()) {
        store.setBackendConfig({ mode: "local" });
      }
      try {
        const res = await api.register({
          name,
          email,
          password,
          ...(kitchenRegion ? { kitchenRegion } : {}),
          handSize
        });
        store.setSession(res);
        showToast("Account created! Let's personalize your cook profile.", "success");
        navigate("#/onboarding");
      } catch (err) {
        draw(err.message);
      }
    });
  }

  draw();
}

export async function renderOnboardingView({ container, store, api, navigate }) {
  const user = store.getActiveUser() || {};
  let flavorSeed = { spiceTolerance: 50, saltPreference: 50, tanginess: 50, richness: 50, aromaFocus: 50 };
  if (store.isDemoMode()) {
    flavorSeed = store.getState().demo.cookingDna.flavorProfile;
  } else {
    try {
      const dna = await api.getDna();
      if (dna?.flavorProfile) flavorSeed = { ...flavorSeed, ...dna.flavorProfile };
    } catch { /* fall back to balanced 50s */ }
  }

  container.innerHTML = `
    <section class="stack" style="max-width:780px;margin:0 auto">
      <div>
        <span class="eyebrow">Cook Onboarding &amp; Calibration</span>
        <h1>Calibrate your kitchen instincts</h1>
        <p class="muted">
          Andaaz Se adapts gesture conversions and Personal Cooking Twin guidance using your region, hand size, and household palate.
        </p>
      </div>

      <div id="onboard-feedback"></div>

      <form id="onboarding-form" class="card stack">
        <h3>1. Kitchen Heritage &amp; Hand Calibration</h3>
        <div class="form-grid">
          <div class="field">
            <label for="ob-name">Cook Name</label>
            <input id="ob-name" name="name" value="${esc(user.name || "")}" required minlength="2" />
          </div>
          <div class="field">
            <label for="ob-region">Kitchen Region / Lineage</label>
            <input id="ob-region" name="kitchenRegion" value="${esc(user.kitchenRegion || "Pune, Maharashtra")}" placeholder="e.g. Pune, Maharashtra" />
          </div>
          <div class="field full">
            <label for="ob-hand">Hand Size (scales chutki, mutthi, anjali estimates)</label>
            <select id="ob-hand" name="handSize">
              <option value="small" ${user.handSize === "small" ? "selected" : ""}>Small (0.85x volume multiplier)</option>
              <option value="medium" ${!user.handSize || user.handSize === "medium" ? "selected" : ""}>Medium (1.00x baseline)</option>
              <option value="large" ${user.handSize === "large" ? "selected" : ""}>Large (1.18x volume multiplier)</option>
            </select>
          </div>
        </div>

        <h3 style="margin-top:0.5rem">2. Starting Flavor Profile (Cooking DNA Seed)</h3>
        <div class="form-grid">
          ${[
            ["spiceTolerance", "Spice Tolerance (Mirch / Thecha)", flavorSeed.spiceTolerance],
            ["saltPreference", "Salt Balance (Namak)", flavorSeed.saltPreference],
            ["tanginess", "Tanginess (Kokum / Lemon / Amchur)", flavorSeed.tanginess],
            ["richness", "Richness (Ghee / Oil / Malai)", flavorSeed.richness],
            ["aromaFocus", "Aroma & Tadka Depth", flavorSeed.aromaFocus]
          ].map(([key, label, val]) => `
            <div class="field">
              <label for="ob-${key}">${esc(label)}: <strong id="val-${key}">${val}</strong>/100</label>
              <input id="ob-${key}" name="${key}" type="range" min="0" max="100" value="${val}" />
            </div>
          `).join("")}
        </div>

        <div class="row-between" style="margin-top:0.75rem">
          <a href="#/home" class="btn btn-secondary">Skip for Now</a>
          <button class="btn btn-primary" type="submit">Save Cook Profile &amp; Enter Kitchen</button>
        </div>
      </form>
    </section>
  `;

  container.querySelectorAll('input[type="range"]').forEach((slider) => {
    slider.addEventListener("input", () => {
      const out = container.querySelector(`#val-${slider.name}`);
      if (out) out.textContent = slider.value;
    });
  });

  container.querySelector("#onboarding-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const profilePatch = {
      name: String(fd.get("name") || "").trim(),
      kitchenRegion: String(fd.get("kitchenRegion") || "").trim(),
      handSize: String(fd.get("handSize") || "medium")
    };
    const dnaPatch = {
      spiceTolerance: Number(fd.get("spiceTolerance")),
      saltPreference: Number(fd.get("saltPreference")),
      tanginess: Number(fd.get("tanginess")),
      richness: Number(fd.get("richness")),
      aromaFocus: Number(fd.get("aromaFocus"))
    };

    const fb = container.querySelector("#onboard-feedback");
    if (store.isDemoMode()) {
      store.updateUser(profilePatch);
      Object.assign(store.getState().demo.cookingDna.flavorProfile, dnaPatch);
      showToast("Demo cook profile updated!", "success");
      navigate("#/home");
      return;
    }

    try {
      const updatedUser = await api.updateMe(profilePatch);
      await api.updateDna(dnaPatch);
      store.updateUser(updatedUser);
      showToast("Cook profile & Cooking DNA saved!", "success");
      navigate("#/home");
    } catch (err) {
      fb.innerHTML = renderErrorBox(err.message);
    }
  });
}
