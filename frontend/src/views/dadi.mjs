import { esc, renderEmpty, renderErrorBox, renderKitchenHelpSubnav, renderLoading, showToast } from "../ui/dom.mjs";

export async function renderDadiDictionaryView({ container, store, api }) {
  let query = "";
  let category = "";
  let terms = [];
  let lookupResult = null;
  let errorMsg = "";

  async function load() {
    if (store.isDemoMode()) {
      terms = store.getState().demo.dadiTerms.filter((t) => {
        if (category && t.category !== category) return false;
        if (query && !`${t.term} ${t.aliases.join(" ")} ${t.meaning}`.toLowerCase().includes(query.toLowerCase())) return false;
        return true;
      });
    } else {
      try {
        const res = await api.listDadiTerms({ q: query, category });
        terms = res.items || [];
      } catch (err) {
        errorMsg = err.message;
      }
    }
  }

  container.innerHTML = renderLoading("Opening Dadi's kitchen glossary...");
  await load();

  function draw() {
    container.innerHTML = `
      <section class="stack">
        <div>
          <span class="eyebrow">Kitchen Help</span>
          <h1>Dadi Dictionary</h1>
          <p class="lead">Decode <em>fodni</em>, <em>vati</em>, <em>chutki bhar</em>, <em>bhunna</em>, and <em>tel chhodna</em> into sensory indicators and metric approximations.</p>
        </div>
        ${renderKitchenHelpSubnav("dadi")}

        ${errorMsg ? renderErrorBox(errorMsg) : ""}

        <form id="dadi-search-form" class="card card-warm form-grid">
          <div class="field">
            <label for="d-q">Instant Lookup (Hindi / Hinglish / Marathi)</label>
            <input id="d-q" name="q" value="${esc(query)}" placeholder="Try: fodni, vati, tel chhodna, bhunna, chutki" />
          </div>
          <div class="field">
            <label for="d-cat">Category</label>
            <select id="d-cat" name="category">
              <option value="">All Categories</option>
              ${["measurement", "technique", "sensory_cue", "heat_control", "flavor_balance"].map((c) =>
                `<option value="${c}" ${category === c ? "selected" : ""}>${c.replace("_", " ")}</option>`
              ).join("")}
            </select>
          </div>
          <div class="field full row">
            <button class="btn btn-primary btn-sm" type="submit">Search &amp; Lookup</button>
            ${["fodni", "vati", "tel chhodna", "bhunna"].map((ex) =>
              `<button type="button" class="btn btn-secondary btn-sm" data-quick="${esc(ex)}">${esc(ex)}</button>`
            ).join("")}
          </div>
        </form>

        ${lookupResult?.bestMatch ? `
          <article class="card card-flagship stack">
            <div class="row-between">
              <span class="badge badge-terracotta">Best Match for "${esc(lookupResult.query)}"</span>
              <span class="badge">${esc(lookupResult.bestMatch.category)}</span>
            </div>
            <h2>${esc(lookupResult.bestMatch.term)} <span class="muted">${esc(lookupResult.bestMatch.hindiScript || "")}</span></h2>
            <p>${esc(lookupResult.bestMatch.meaning)}</p>
            <p class="mono">Approx metric: ${esc(lookupResult.bestMatch.approxMetric)}</p>
            ${lookupResult.bestMatch.dadiTip ? `<div class="alert alert-info"><strong>Dadi Tip:</strong> ${esc(lookupResult.bestMatch.dadiTip)}</div>` : ""}
          </article>
        ` : ""}

        ${terms.length === 0
          ? renderEmpty("No matching glossary terms", "Try another spelling or contribute your own family kitchen term below.")
          : `
            <div class="grid-2">
              ${terms.map((t) => `
                <article class="card stack">
                  <div class="row-between">
                    <span class="badge badge-saffron">${esc(t.category)}</span>
                    <span class="badge">${esc(t.region || "Pan-Indian")}</span>
                  </div>
                  <h3>${esc(t.term)} <span class="muted" style="font-weight:400">${esc(t.hindiScript || "")}</span></h3>
                  <p style="margin:0">${esc(t.meaning)}</p>
                  <p class="mono muted" style="margin:0">${esc(t.approxMetric || "")}</p>
                  ${(t.aliases || []).length ? `<div class="row">${t.aliases.map((a) => `<span class="badge">${esc(a)}</span>`).join("")}</div>` : ""}
                  ${t.dadiTip ? `<p class="field-hint"><strong>Tip:</strong> ${esc(t.dadiTip)}</p>` : ""}
                  ${store.getActiveUser() && t.createdBy === store.getActiveUser().userId ? `<div><button class="btn btn-danger btn-sm" data-del-term="${esc(t.termId)}" type="button">Delete Custom Term</button></div>` : ""}
                </article>
              `).join("")}
            </div>
          `}

        ${store.isAuthenticated() ? `
          <form id="dadi-create-form" class="card stack">
            <h3>Contribute a Family Kitchen Term</h3>
            <div class="form-grid">
              <div class="field"><label>Term *</label><input name="term" required placeholder="e.g. Bhakri Thapne" /></div>
              <div class="field">
                <label>Category *</label>
                <select name="category">
                  <option value="technique">technique</option>
                  <option value="measurement">measurement</option>
                  <option value="sensory_cue">sensory_cue</option>
                  <option value="heat_control">heat_control</option>
                  <option value="flavor_balance">flavor_balance</option>
                </select>
              </div>
              <div class="field"><label>Aliases (comma-separated)</label><input name="aliases" placeholder="thapne, patting bhakri" /></div>
              <div class="field"><label>Region</label><input name="region" placeholder="Maharashtra" /></div>
              <div class="field full"><label>Meaning *</label><textarea name="meaning" required placeholder="Explain how your family uses this term..."></textarea></div>
              <div class="field full"><label>Dadi Tip</label><input name="dadiTip" placeholder="Key sensory advice..." /></div>
            </div>
            <div><button class="btn btn-primary btn-sm" type="submit">Add to Dadi Dictionary</button></div>
          </form>
        ` : `<div class="alert alert-info">Sign in to contribute your own family terms to the Dadi Dictionary.</div>`}
      </section>
    `;

    container.querySelector("#dadi-search-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      query = String(fd.get("q") || "").trim();
      category = String(fd.get("category") || "");
      lookupResult = null;
      if (query && !store.isDemoMode()) {
        try { lookupResult = await api.lookupDadiTerm(query); } catch { /* ignore */ }
      }
      await load();
      draw();
    });

    container.querySelectorAll("[data-quick]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        query = btn.dataset.quick;
        category = "";
        if (!store.isDemoMode()) {
          try { lookupResult = await api.lookupDadiTerm(query); } catch { /* ignore */ }
        } else {
          const hit = store.getState().demo.dadiTerms.find((t) =>
            t.term.toLowerCase().includes(query) || t.aliases.some((a) => a.toLowerCase() === query)
          );
          lookupResult = { query, bestMatch: hit || null };
        }
        await load();
        draw();
      });
    });

    container.querySelector("#dadi-create-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        term: String(fd.get("term") || "").trim(),
        category: String(fd.get("category") || "technique"),
        aliases: String(fd.get("aliases") || "").split(",").map((s) => s.trim()).filter(Boolean),
        region: String(fd.get("region") || "Family Kitchen").trim(),
        meaning: String(fd.get("meaning") || "").trim(),
        dadiTip: String(fd.get("dadiTip") || "").trim() || undefined
      };
      if (store.isDemoMode()) {
        store.getState().demo.dadiTerms.unshift({ termId: `demo_term_${Date.now()}`, ...body, source: "community" });
        query = "";
        category = "";
        lookupResult = null;
        showToast("Demo term added!", "success");
        await load();
        draw();
        return;
      }
      try {
        await api.createDadiTerm(body);
        query = "";
        category = "";
        lookupResult = null;
        showToast("Family term added to Dadi Dictionary!", "success");
        await load();
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelectorAll("[data-del-term]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.delTerm;
        if (store.isDemoMode()) {
          store.getState().demo.dadiTerms = store.getState().demo.dadiTerms.filter((t) => t.termId !== id);
          showToast("Demo term removed.", "info");
          await load();
          draw();
          return;
        }
        try {
          await api.deleteDadiTerm(id);
          showToast("Custom family term deleted.", "info");
          await load();
          draw();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  draw();
}
