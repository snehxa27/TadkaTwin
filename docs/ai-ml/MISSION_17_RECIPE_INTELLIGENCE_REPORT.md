# Andaaz Se — Mission 17 Report: Evidence-Backed Automatic Recipe Intelligence

**Date:** 2026-12-19  
**Budget Spent:** ₹0  
**AWS Live Changes:** None (local build & tests only; `dist/andaaz-se-api.zip` rebuilt and cold-start verified)

---

## 1. End-to-End Feature Built

Users can now turn verified AI detections from a cooking video into an editable, saved family recipe in **My Recipes**:

> **Upload Cooking Video → Extract Frames → Real `qwen3.5:2b` AI Analysis → User Confirms / Corrects / Rejects Observations → `POST /media/:mediaId/recipe-draft` → Review & Edit Draft (with Provenance & Missing-Info Prompts) → Save via `POST /recipes` → Persisted in My Recipes & Recipe Detail**

### Files Created & Modified
- **Deterministic Draft Assembler:** [recipeDraft.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/intelligence/recipeDraft.mjs)
- **Video Analysis API & Route:** [videoAnalysis.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/videoAnalysis.mjs#L929-L936), [app.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/app.mjs#L305-L308) (`POST /media/:mediaId/recipe-draft`), [API_DOCUMENTATION.md](file:///Users/sneha/Desktop/andaaz-se-api/API_DOCUMENTATION.md#L109-L110)
- **Backwards-Compatible Recipe Provenance Persistence:** [recipes.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/recipes.mjs#L15-L120) (optional `sourceVideo`, `provenance`, `quantitySource`, `quantityConfidence`, `evidenceRefs`)
- **Frontend Draft Flow & Provenance UI:** [client.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/api/client.mjs#L186-L187), [store.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/state/store.mjs#L42-L157), [media.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/views/media.mjs#L473-L489), [recipes.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/views/recipes.mjs#L4-L600)
- **Automated Tests:** [videoAnalysis.test.mjs](file:///Users/sneha/Desktop/andaaz-se-api/test/videoAnalysis.test.mjs#L361-L561), [frontend.test.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/test/frontend.test.mjs#L609-L621), [e2e.test.mjs](file:///Users/sneha/Desktop/andaaz-se-api/test/e2e.test.mjs#L805)

---

## 2. Honest Separation: What Is AI-Generated vs. Rule-Based vs. User-Supplied

| Piece of the Recipe | Source / Provenance | Honest Mechanism |
|---|---|---|
| Initial ingredient, utensil, action & stage detections | **`Visually Observed`** (`model_prediction`) | Real local neural inference via Ollama **`qwen3.5:2b` (`Q8_0` + 331M CLIP)** on extracted video frames |
| Trusted ingredients, corrected labels, utensils, observed actions & stages | **`User Confirmed`** (`user_confirmed`) | Human-in-the-loop **Confirm** or **Correct** click; **rejected** and **unverified** AI predictions are strictly excluded |
| Suggested recipe title, dish type, chronological stage grouping, duration & heat defaults, and missing-info checklist | **`Estimated`** (`deterministic_rule`: `recipe_draft_assembler_v1`) | Deterministic rule-based assembler — never disguised as an LLM or AI prediction |
| Exact metric quantities, Andaaz gestures, family measurements, custom title/instructions, sensory cues | **`User Supplied`** (`user_supplied`) | Entered or edited by the cook in the review form before saving; **never invented from 2D video frames** |

---

## 3. Real End-to-End Test Results (Actual 7.95 MB Momo Video)

### A. Automated Suite (`npm test`)
- **60 / 60 PASSED** (`0` failed, `0` skipped, `2.36s`), **79 / 79** `API_DOCUMENTATION.md` route parity.
- `npm run package:lambda`: **PASSED** (`dist/andaaz-se-api.zip`, `35` files, `109.86 KB`, SHA-256 `4f595e48f27a551ac64718c9dd2df7129cd781d1845d4227d23ad52da3cdd89f`, cold-start verified).

### B. Real `qwen3.5:2b` + Real Chrome Desktop (1440×900) & Mobile (390×844) Verification
Executed end-to-end against live SQLite-backed backend + live frontend using the actual 7.95 MB momo chutney cooking video:
- **Real Frame Extraction:** `11` frames extracted via `macos_avfoundation`.
- **Real `qwen3.5:2b` Inference:** **`3 / 3` sampled frames analyzed, `0` warnings, `18` real observations** in `164.0s`.
- **Insufficient-Evidence Guard (Chrome UI):** Clicking `Generate Recipe Draft` with `0` confirmed observations stayed on `#/media/video` and displayed the **"Insufficient Verified Evidence"** warning (never fabricated a recipe).
- **Human Verification in Chrome UI:** Confirmed `chili sauce`, `tray`, `preparation`, `stirring`; corrected `potato` → **`steamed momos`**; rejected `tomatoes` (noise test) → live UI showed `✓ 4 confirmed · ✎ 1 corrected · ✕ 1 rejected`.
- **Recipe Draft Review (`#/recipes/new`):** Pre-filled ONLY `Chili Sauce` and `Steamed Momos` (excluded rejected + 12 unverified predictions), kept metric quantities empty (`["", ""]` — zero invented numbers), displayed `User Confirmed` / `Estimated` / `qty conf: none` badges + frame timestamp pills (`00:00.0 · vfr_217e5c`), and displayed the **Information Needed From You Before Saving** checklist.
- **Edit & Save (`POST /recipes`) + Persistence After Reload:** Edited title to **`Aaji's Verified Momo Chutney`**, supplied `3 medium` + `1 steel katori`, clicked **Publish Family Recipe** → saved (`rcp_81ccbb79823440`), rendered the **Video Evidence & Provenance** card + distinct `User Confirmed` / `User Supplied` badges, **persisted identically across full `Page.reload()`**, and appeared in **My Recipes (`#/recipes`)** with a **`Video-Backed`** badge.
- **Mobile 390×844 Layout & Console Health:** Zero horizontal overflow (`390/390px`) on saved Recipe Detail, My Recipes, and Upload Video; **`0` console errors**, **`0` uncaught page errors**. (Note: one automated timing assertion on mobile `#/media/video` ran at `600ms` while the page's async loader spinner was still active, with `390/390px` zero overflow.)

### C. Screenshots of the Complete Workflow
1. [17-m17-verified-observations-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/17-m17-verified-observations-desktop.png) — Confirmed, corrected (`steamed momos`), and rejected real `qwen3.5:2b` observations + `Generate Recipe Draft (5 verified)` CTA
2. [18-m17-recipe-draft-review-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/18-m17-recipe-draft-review-desktop.png) — Editable Video Recipe Draft review form with `User Confirmed`, `Estimated`, `qty conf: none`, timestamped frame pills, and blank `"By taste"` quantities
3. [19-m17-saved-recipe-detail-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/19-m17-saved-recipe-detail-desktop.png) — Saved `Aaji's Verified Momo Chutney` with **Video Evidence & Provenance** card (`4 confirmed`, `1 corrected`, `1 rejected excluded`, `qwen3.5:2b`, `recipe_draft_assembler_v1`)
4. [20-m17-my-recipes-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/20-m17-my-recipes-desktop.png) — Saved recipe visible in **My Recipes** with `Video-Backed` badge
5. [21-m17-recipe-detail-mobile.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/21-m17-recipe-detail-mobile.png) — Clean 390×844 mobile Recipe Detail layout

---

## 4. Known Limitations

1. **Draft Persistence Before Save:** The in-progress un-saved draft is held in frontend memory (`store.pendingRecipeDraft`); refreshing `#/recipes/new` before clicking **Publish Family Recipe** resets to a blank editor (returning to `#/media/video` and clicking `Generate Recipe Draft` regenerates it instantly since all confirmed/corrected observations are persisted in SQLite/DynamoDB).
2. **No Spoken Instruction Extraction Yet:** Because Whisper `ggml-small.bin` is not downloaded yet, spoken recipe measurements/steps in the video's audio track are not extracted yet — users supply exact quantities, heat, and family tips in the review step.
3. **Live AWS Not Updated Yet:** `POST /media/:mediaId/recipe-draft` (route #79) is packaged and cold-start verified in `dist/andaaz-se-api.zip` but not deployed to live AWS Lambda yet.
