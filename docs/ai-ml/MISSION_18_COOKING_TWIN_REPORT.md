# Andaaz Se — Mission 18 Report: Personal Cooking Twin MVP

**Date:** 2026-12-19  
**Budget Spent:** ₹0  
**AWS Live Changes:** None (local implementation, tests, and `dist/andaaz-se-api.zip` cold-start rebuild only)

---

## 1. What Was Built

Reusing Andaaz Se's existing `cookingTwin.mjs`, `cookingDna.mjs`, session/stage tracking, and Mission 17 recipe provenance, we delivered a complete, demonstrable **Personal Cooking Twin MVP** showing how one family member's cooking pattern is preserved and compared against another person's cooking session.

### Files Modified
- **Deterministic Comparison Engine ([cookingTwin.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/cookingTwin.mjs)):**
  - Enriched `buildReferencePatternSignature()` to carry optional Mission 17 `recipeProvenance` alongside all 7 habit dimensions (`ingredientProportions`, `cookingDurations`, `heatPreferences`, `sensoryCues`, `techniquePreferences`, `familyMeasurements`, `commonDeviations`).
  - Enriched `compareSessionToReference()` & `compareSession()` (reusing `POST /cooking-twin/compare` with zero breaking changes) to compute:
    - **`referenceCookProfile` & `currentCookProfile`** (cook labels, archetypes, heat styles, total durations, family measurements, Mission 17 video badge).
    - **`matchingTechniques[]`** (heat control, timing pace, and verified sensory cues backed by concrete `evidenceIds`).
    - **`sequenceComparison`** (`referenceSequence` vs `currentSequence`, `skippedStages`, `outOfOrderStages`, `extraStages`).
    - **`proportionComparison`** (compares ingredient ratios and logged `session.deviations` **only** when quantified evidence exists on both sides — never invents differences when quantities are missing).
    - **Honest timing & `missingEvidence[]`** (`timingEvidenceAvailable: false` when timestamps/durations are missing; never pretends a missing timestamp is an on-pace match).
    - **Transparent `scoreBreakdown.formula`** (`(timing × 0.40) + (cues × 0.40) + (heat × 0.20) = raw → rounded to nearest 5 ± margin`) explicitly tagged `deterministicEngine: true`, `aiModelUsed: false`, `provenanceClass: "deterministic_rule"`.
    - **`nextGuidance[]` with `evidenceExplanation` & `evidenceIds`** explaining why each personalised suggestion was made.
- **Polished Frontend Comparison Screen ([twin.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/views/twin.mjs)):**
  - Side-by-side **Reference Cook Profile** & **Current Cook Profile** cards.
  - Alignment ring with explicit **Deterministic Rule Engine (`aiModelUsed: false — Not AI`)** badge, **Transparent Calculation** formula box, **Confidence**, **Missing Evidence**, and **Evidence Conflicts** panels.
  - Dedicated **Matching Techniques**, **Cooking Sequence Differences**, **Ingredient & Proportion Differences**, **Personalised Guidance & Evidence Backing**, **Stage-by-Stage Comparison**, and **Evidence Provenance References** (linked to the session Evidence Timeline).
  - Reload-safe persistence (`andaazse.twinLastCompare.v1`) so saved reference patterns and active comparisons survive `Page.reload()`.
- **Regression Tests:** [intelligence.test.mjs](file:///Users/sneha/Desktop/andaaz-se-api/test/intelligence.test.mjs#L333-L435).

---

## 2. Real Cross-Cook Comparison Demonstration (`Sunita Aaji` vs. `Meera`)

Executed against live SQLite-backed backend + real Chrome browser using saved recipe **Aaji's Zanzanit Pithla** (`Besan 100g / 1 level steel vati`, `Oil 20ml / 1 drizzle_circle`, `Green Chili 15g / 3 medium green chilies`, `Hing / 1 chutki`):

### A. Full Cross-Cook Comparison (`Meera's First Pithla` vs. `Sunita Aaji's Gold-Standard Pithla`)
- **Engine & Honesty:** `personal_cooking_twin_compare_v2` — **`deterministicEngine: true`**, **`aiModelUsed: false`**, **`provenanceClass: "deterministic_rule"`** (NOT AI inference).
- **Overall Alignment Score:** **`65 / 100`** (`55–75 ± 10 pts`, band: **`close_track`**)
- **Transparent Calculation:** `(75 × 0.40) + (50 × 0.40) + (70 × 0.20) = 64 → rounded to 65 (±10 pts)`
- **Confidence:** **`70% (medium)`** — reduced honestly because of **1 detected evidence conflict**:
  - *Conflict:* Speech note `"Keeping gas on sim while simmering pithla"` conflicted with Stage 3 logged heat `"high"` (`heat_transcript_mismatch`).
- **Matching Techniques Verified (4):**
  - Stage 1 `Fodni / Tempering`: matched low heat, matched timing (`175s` vs `180s`, within ±15%), verified `mustard_splutter` (`stg_1682256769`, `frm_7a8e61120c09`).
  - Stage 3 `Slow Simmer`: verified `kaccha_pan_nikalna` (`stg_08788768f6`, `obs_7f78c1a84315`).
- **Sequence Comparison:** Aligned (`tempering → mixing → simmering`), `0` skipped, `0` out-of-order.
- **Ingredient / Proportion Differences (Evidence-Backed):**
  - `green chili` (`Logged Deviation`): *"Current cook logged using 'more' green chili."* (Zero invented ratios.)
- **Personalised Guidance with Evidence Backing:**
  1. Verify conflicting heat vs. speech signal on `Slow Simmer`.
  2. Check missing `lump_free_batter` on `Besan Whisk & Mix` (*Evidence: Reference expects `[lump_free_batter]`, current recorded `[none]`*, `stg_77d923e6ad`).
  3. Check missing `oil_separation` on `Slow Simmer` (*Evidence: Reference expects `[oil_separation, kaccha_pan_nikalna]`, current recorded `[kaccha_pan_nikalna]`*, `stg_08788768f6`, `obs_7f78c1a84315`).

### B. Sparse / Missing Evidence Session (`Meera's Unstarted Freestyle Draft` vs. `Sunita Aaji`)
- **Confidence:** Honestly dropped to **`low`** (`±20 pts` wide margin).
- **Ingredient Proportions:** `evidenceAvailable: false`, `differences: []` (*"No quantified proportions or deviations available on both sides — no ingredient differences invented."*).
- **Sequence & Missing Evidence:** Flagged `2 of 3` reference stages (`Besan Whisk & Mix`, `Slow Simmer`) as pending/missing and explicitly surfaced `Missing Evidence` alerts in the UI.

---

## 3. Test Results & Screenshots

- **Automated Test Suite (`npm test`):** **61 / 61 PASSED** (`0` failed, `0` skipped, `2.46s`, `79 / 79` API doc parity).
- **Real Chrome Desktop (1440×900) & Mobile (390×844) QA:** **15 / 15 PASSED** (`0` console errors, `0` page errors, `0px` horizontal overflow, full `Page.reload()` persistence verified).
- **Lambda Package (`npm run package:lambda`):** **PASSED** (`dist/andaaz-se-api.zip`, `35` files, `112.32 KB`, SHA-256 `ff3e0df2d93f51917d6ea63984ae99d520677697ce619f029e221cbfede7b329`, cold-start verified).
- **Screenshots:**
  1. [22-m18-reference-pattern-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/22-m18-reference-pattern-desktop.png) — Sunita Aaji's saved Reference Pattern (heat, sequence, timings, proportions, family measurements, sensory cues)
  2. [23-m18-twin-comparison-top-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/23-m18-twin-comparison-top-desktop.png) — Side-by-side Reference Cook (`Sunita Aaji`) & Current Cook (`Meera`) profiles + Alignment Score (`65/100`)
  3. [24-m18-twin-comparison-details-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/24-m18-twin-comparison-details-desktop.png) — Matching techniques, sequence order, evidence-backed ingredient deviation, and personalised guidance with evidence IDs
  4. [25-m18-twin-comparison-mobile.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/25-m18-twin-comparison-mobile.png) — Clean 390×844 mobile layout (zero horizontal overflow)

---

## 4. Honest Limitations

1. **Deterministic Comparison Only (`aiModelUsed: false`):** Cross-cook alignment, sequence checks, proportion checks, and coaching guidance are transparent deterministic rules — not a trained ML or neural video-comparison model.
2. **Evidence Quality Depends on Logged Observations:** If a cook does not record stage durations, sensory cues, frames, or recipe quantities, the Twin honestly lowers confidence and flags `Missing Evidence` rather than guessing.
3. **Live AWS Not Updated Yet:** The enhanced comparison fields are packaged in `dist/andaaz-se-api.zip` (cold-start verified) and ready whenever you approve deploying to live AWS Lambda.
