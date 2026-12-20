# Andaaz Se — Cooking Intelligence Specification

## Capability Matrix (Strict Honesty Taxonomy)

Every intelligence endpoint explicitly declares its provenance and model type (`usesNeuralModel`, `aiModelUsed`, `aiVisionApplied`, `visionInferenceOnServer`, `visuallyDetected`, `provenanceClass`) so clients and users never mistake deterministic inference or manual entries for live computer vision.

| Capability | Status Today | Inference Type | Actual Neural ML Running? | Endpoint(s) |
|---|---|---|---|---|
| **Gesture-to-Quantity v2** | Implemented & Tested | Deterministic physics + bulk density + calibration | **No** (`visionInferenceOnServer: false`; `visuallyDetected` is `true` ONLY when client supplies `landmarkSpanRatio` / `client_landmark_estimate`) | `GET /intelligence/gestures`, `POST /intelligence/gesture-to-quantity` |
| **Cooking Stage Recognition v1** | Implemented & Tested | Deterministic multimodal rule engine + pluggable adapter registry | **No** (`usesNeuralModel: false`; `stage_rules_v1` active; ONNX/Whisper slots defined) | `GET /intelligence/stage-models`, `POST /intelligence/recognize-stage` |
| **Multimodal Provenance & Conflict Detection** | Implemented & Tested | Deterministic cross-modality validator | **No** (rule-based consistency checks across speech, heat, visual cues, and measurements) | `POST/GET /sessions/:id/observations`, `GET /sessions/:id/timeline` |
| **Cooking DNA** | Implemented & Tested | Statistical aggregation over real session & rescue history | **No** (deterministic statistics) | `GET/PATCH /cooking-dna`, `POST /cooking-dna/recompute`, `POST /cooking-dna/calibration` |
| **Personal Cooking Twin v2** | Implemented & Tested | 7-dimension habit extractor + weighted cross-cook alignment comparator | **No** (`aiModelUsed: false`) | `GET /cooking-twin/summary`, `POST /cooking-twin/adapt`, `/predict`, `/reference-patterns`, `/compare` |
| **Recipe Rescue v2** | Implemented & Tested | Dish-aware culinary chemistry playbook + pantry ranker | **No** (curated domain rules with `whyItHelps` & `limitations`) | `GET /rescue/problems`, `POST /rescue/diagnose`, `GET /rescue/history`, `POST /rescue/:id/feedback` |
| **Raw Pixel CV / ASR Audio Transcription** | Interface Ready Only | Future local/edge open-source model plug-ins | **Not installed** (see `MODEL_EVALUATION.md`) | Pluggable into `StageRecognizerRegistry` & `/sessions/:id/observations` |

---

## 1. Gesture-to-Quantity Intelligence (`src/modules/gestureIntelligence.mjs`)

- **Inputs:**
  - `gesture` (12 Indian gestures/utensils: `chutki`, `teen_ungli_chutki`, `mutthi`, `anjali`, `half_palm`, `chamach`, `bada_chamach`, `katori_small`, `katori_standard`, `karchi`, `pour_sec`, `drizzle_circle`)
  - `ingredient` (27+ Indian/regional density profiles including Maharashtrian `poha` `0.28 g/ml`, `besan` `0.52 g/ml`, `jowar_flour` `0.56 g/ml`, `shengdane` `0.62 g/ml`)
  - `handSize` (`small` `0.85x`, `medium` `1.0x`, `large` `1.18x`) + automatic user Cooking DNA `personalMultiplier`
  - `utensil` (9 traditional vessels: `small_steel_vati`, `standard_katori`, `serving_ladle`, `tadka_pan`, etc.) + `fillLevel` (`scant`, `level`, `heaped`, `overflowing`)
  - `referenceMeasurement` (`{ quantity, unit: "g" | "ml", label? }`) — anchors household vessel volume and tightens uncertainty spread by 45%
  - `inputSource` (`manual_entry` | `client_landmark_estimate` | `calibrated_scale`) and `evidenceQuality` (`high` | `medium` | `low`)
- **Outputs:** `estimatedQuantity`, `unit` (`g` or `ml`), `uncertaintyRange` (`{ min, max, unit, spreadPct }`), `confidence` + `confidenceBand` + `lowConfidence`, `visuallyDetected` (guaranteed `false` for `manual_entry`), `provenance`, `explanation[]`, plus full gram/ml/tsp/tbsp breakdown.

---

## 2. Cooking Stage Recognition (`src/intelligence/stageRecognition.mjs`)

Classifies cooking activity into **7 canonical stages**:
1. `preparation`
2. `heating`
3. `tempering` (tadka / fodni / chhonk)
4. `mixing`
5. `simmering` (slow cover cook / dum)
6. `roasting` (bhunna / tawa roast / puffing)
7. `finishing` (garnish / lemon / dhaungar / resting)

- Fuses `visualCues[]`, `stageName`, `instruction`, `transcript` (English + Hinglish + Marathi), `utensil`, `heatLevel`, `elapsedSec`, and `previousStage` transition priors.
- Detects signal contradictions (e.g., thermal visual cue while `heatLevel: "off"`, or low-heat transcript while `heatLevel: "high"`), drops confidence explicitly, and returns `predictedStage: "unknown"` (`confidence: 0.15`) rather than guessing when evidence is missing.

---

## 3. Personal Cooking Twin v2 (`src/modules/cookingTwin.mjs`)

Learns **7 explicit habit dimensions** when capturing a cook's Reference Pattern:
1. `ingredientProportions` (ratios relative to base main ingredient)
2. `cookingDurations` (per-stage and total duration)
3. `heatPreferences` (dominant heat level, distribution, preferred heat style)
4. `sensoryCues` (confirmed & observed sensory checkpoints)
5. `techniquePreferences` (canonical stage sequence via stage recognizer, archetype, improvisation index)
6. `familyMeasurements` (`familyMeasurement` / `andaazUnit` expressions)
7. `commonDeviations` (recurring adjustments across completed sessions)

**Cross-Cook Comparison (`POST /cooking-twin/compare`):**
- Rounds scores to the nearest 5 (`overallAlignmentScore`) and reports an explicit `alignmentRange` (`±5` high confidence, `±10` medium, `±20` low) to avoid misleading false precision.
- Computes weighted alignment: **40% Timing**, **40% Sensory Cues**, **20% Heat & Technique** (minus penalties for warning frames & rescues).
- Attaches `confidence`, `confidenceBand`, `confidenceReasons[]`, `conflictsDetected[]`, provenance-tagged `evidenceReferences[]`, stage-by-stage diffs, and prioritized `actionableNextSteps[]`.

---

## 4. Recipe Rescue v2 (`src/data/rescuePlaybook.mjs`, `src/modules/recipeRescue.mjs`)

Supports all core failure modes (`too_salty`, `too_spicy`, `too_thick`, `too_watery`, `burnt_bottom`/`burnt`, `undercooked`, `undercooked_dal`, `overcooked`, plus `curdled_yogurt`, `raw_masala_smell`, `sticky_rice`, `too_sour`, `bland`). Every fix explains:
- **`whyItHelps`**: culinary chemistry/physics rationale.
- **`limitations`**: honest boundary of what the fix cannot undo.
- **`pantryReady` & `missingPantry`**: ranked for what the cook actually has on hand.
