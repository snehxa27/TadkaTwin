// Provider-independent multimodal Vision AI layer for Andaaz Se (Phase 2).
// Supports:
//   1. `ollama_vlm`    — Free local open-source VLM via Ollama (default: qwen3.5:2b Q8_0 + 331M CLIP vision, 2.3 GB VRAM on Mac M1 8 GB, Apache 2.0)
//   2. `nemotron_omni` — NVIDIA Nemotron 3 Nano Omni via OpenAI-compatible vLLM / NIM endpoint (requires GPU / NEMOTRON_API_URL)
// Supports 2-frame temporal context for honest cooking action detection and explicit ambiguity/visibility tagging.
// Never fabricates detections when a provider is unavailable or returns invalid output.

const ALLOWED_ACTIONS = new Set([
  "chopping", "mixing", "stirring", "frying", "boiling",
  "grinding", "pouring", "kneading", "rolling_dough", "adding_ingredients", "none"
]);
const ACTION_SYNONYMS = {
  rolling: "rolling_dough",
  rolling_bread: "rolling_dough",
  flattening: "rolling_dough",
  adding: "adding_ingredients",
  ingredient_addition: "adding_ingredients",
  sprinkling: "adding_ingredients",
  deep_frying: "frying"
};

const ALLOWED_ACTION_EVIDENCE_TYPES = new Set([
  "temporal_motion", "visible_process", "static_uncertain", "none"
]);

const ALLOWED_STAGES = new Set([
  "preparation", "ingredient_addition", "cooking", "mixing", "finishing", "serving"
]);

const ALLOWED_VISIBILITY = new Set(["clear", "partial", "ambiguous"]);
const VISIBILITY_TO_LEGACY = {
  clearly_visible: "clear",
  clear: "clear",
  partially_visible: "partial",
  partial: "partial",
  uncertain: "ambiguous",
  ambiguous: "ambiguous",
  not_detected: "ambiguous"
};
const LEGACY_TO_VISIBILITY_STATE = {
  clear: "clearly_visible",
  partial: "partially_visible",
  ambiguous: "uncertain"
};

// Conservative, non-calibrated certainty caps for small local VLMs (prevents misleading 95-99% claims).
const CERTAINTY_CAPS = {
  clearly_visible: { max: 0.82, fallback: 0.72, band: "high" },
  partially_visible: { max: 0.58, fallback: 0.48, band: "medium" },
  uncertain: { max: 0.42, fallback: 0.35, band: "low" },
  text_only: { max: 0.48, fallback: 0.42, band: "text_only" }
};

const NON_UTENSIL_TERMS = /\b(hand|hands|finger|fingers|thumb|arm|person|cook|chef|human|nail|nails|wrist)\b/i;
const IMPLIED_OR_UNSEEN_RE = /\b(implied|inferred|assumed|off-?screen|hidden|not visible|out of frame|probably|likely|expected)\b|\(implied\)/i;
const TEXT_ONLY_EVIDENCE_RE = /\b(label|text|caption|overlay|written|title|packaging|sign|subtitle|word|reads?)\b/i;
const PHYSICAL_FOOD_CUE_RE = /\b(chunks?|pieces?|cubes?|slices?|liquid|oil|melted|golden|brown|red|green|yellow|white|fried|baked|steamed|boiled|in pan|in pot|in kadhai|in bowl|on plate|on tray|on platter|crust|dough|batter|paste|sauce|chutney|corn|pepper|capsicum|bread|puff)\b/i;
const UNVERIFIED_POWDER_NAME_RE = /^(flour|maida|atta|salt|sugar|baking powder|baking soda|cornstarch|cornflour|starch|powder)$/i;
const VAGUE_POWDER_EVIDENCE_RE = /\b(white powder|powder|dust|flour-like|sprinkle)\b/i;
const AMBIGUOUS_CHUNK_EVIDENCE_RE = /\b(?:(?:white|pale|yellowish|cream|light)\s+(?:(?:chopped|diced|cut|sliced|minced|grated|crumbled|shredded|small|raw|boiled)\s+)*(?:chunks?|pieces?|cubes?|bits?|slices?|crumbles?|shreds?|substance|paste|fluid)|(?:chopped|diced|cut|grated|crumbled)\s+(?:white|pale|yellowish|cream|light)\s+(?:chunks?|pieces?|cubes?|bits?|cheese|paneer|onions?))\b/i;
const GENERIC_UNCERTAIN_FOOD_RE = /^(oil\/fat|oil\/ghee|oil|fat|yellow liquid|white liquid|yellowish paste|pale paste|pale chopped pieces|chopped pieces|white chunks|spice mix|unknown food|unidentified food)$/i;
const PLATTER_SHOWCASE_RE = /\b(on (?:a )?(?:black )?(?:serving )?(?:tray|platter)|holding (?:a |the )?(?:black )?(?:serving )?(?:tray|platter)|finished (?:dish|product)|bread puffs? on (?:a )?(?:black )?(?:tray|platter))\b/i;
const PROMPT_CATEGORY_HEADER_RE = /^\([a-d]\)\s*|^(stove cookware|handheld tools?|prep tools?|serving vessels?|kitchen utensils?)$/i;
const PROMPT_ECHO_TEXT_RE = /\b(cooking frame|frame [ab]|text overlay|caption_overlay|packaging_label|strict grounding|visualevidence|no text|none|n\/a)\b|\b\d{2}:\d{2}\.\d\b/i;
const STUTTER_RE = /\b([a-z]{3,})(?:es|s)?\s+\1(?:es|s)?\b/i;
const SYNONYM_LIST_NOUNS = new Set([
  "plate", "plates", "tray", "trays", "platter", "platters", "dish", "dishes",
  "bowl", "bowls", "pot", "pots", "pan", "pans", "kadhai", "kadai", "wok", "skillet",
  "vessel", "vessels", "container", "containers", "utensil", "utensils", "cookware",
  "spoon", "spoons", "spatula", "spatulas", "knife", "knives", "fork", "forks", "ladle",
  "counter", "table", "surface", "kitchen", "appliance", "stove", "oven", "microwave",
  "board", "cup", "jar", "bottle", "skimmer"
]);
const UTENSIL_NOUN_RE = /\b(pot|pan|kadhai|kadai|tawa|wok|skillet|bowl|plate|platter|tray|baking sheet|sheet pan|spoon|spatula|ladle|fork|knife|whisk|tongs?|lid|jar|bottle|stove|burner|cutting board|chopping board|utensil|vessel|cookware|grater|strainer|colander|sieve|cup|mug|glass|container|skimmer|jhaara|rolling pin|belan|chakla)\b/i;
const SERVING_STAGE_CUE_RE = /\b(display(ed|ing)?|held up|holding.*(plate|tray|platter)|finished (dish|product)|ready to serve|plated)\b/i;

const STOVE_OR_STIR_TOOL_RE = /\b(kadhai|kadai|pot|pan|wok|skillet|stove|burner|flame|hot oil|spatula|spoon|ladle|whisk|skimmer)\b/i;

function resolveConcreteUtensilName(rawName, evidence) {
  let clean = String(rawName || "").trim().toLowerCase().replace(/^\([a-d]\)\s*/i, "").trim();
  if (!PROMPT_CATEGORY_HEADER_RE.test(clean)) return clean;
  const ev = String(evidence || "").toLowerCase();
  if (/\b(kadhai|kadai|wok)\b/.test(ev)) return "kadhai";
  if (/\b(frying pan|skillet|pan)\b/.test(ev)) return "frying pan";
  if (/\b(cooking pot|pot)\b/.test(ev)) return "cooking pot";
  if (/\b(wooden spatula|spatula)\b/.test(ev)) return "wooden spatula";
  if (/\b(slotted skimmer|skimmer|mesh tool|jhaara)\b/.test(ev)) return "slotted skimmer";
  if (/\b(metal spoon|serving spoon|spoon)\b/.test(ev)) return "metal spoon";
  if (/\b(rolling pin|belan)\b/.test(ev)) return "rolling pin";
  if (/\b(marble board|rolling board|chakla)\b/.test(ev)) return "rolling board";
  if (/\b(platter|tray)\b/.test(ev)) return "serving platter";
  if (/\b(plate)\b/.test(ev)) return "plate";
  if (/\b(bowl)\b/.test(ev)) return "mixing bowl";
  return "";
}

export const VISION_PROMPT_PROFILE = String(process.env.VISION_PROMPT_PROFILE || "v4.1").trim().toLowerCase() === "v4" ? "v4" : "v4.1";
export const VISION_PROMPT_VERSION = VISION_PROMPT_PROFILE === "v4" ? "v4_grounded" : "v4.1_grounded";

export function validateVisualEvidence(raw) {
  const text = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 140);
  if (text.length < 2) return { valid: false, text: "", reason: "empty" };
  if (PROMPT_ECHO_TEXT_RE.test(text)) return { valid: false, text: "", reason: "prompt_echo" };
  if (STUTTER_RE.test(text)) return { valid: false, text: "", reason: "repetitive" };

  const tokens = text.toLowerCase().replace(/[^a-z0-9\s/-]/g, " ").split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { valid: false, text: "", reason: "empty" };

  // Detect repeated-stem word loops (e.g. "platter platters plate" or "spoon spoon utensil")
  const stemCounts = new Map();
  let distinctObjectNouns = new Set();
  for (const tok of tokens) {
    const stem = tok.replace(/(?:es|s)$/, "");
    if (stem.length >= 3) stemCounts.set(stem, (stemCounts.get(stem) || 0) + 1);
    if (SYNONYM_LIST_NOUNS.has(tok)) distinctObjectNouns.add(stem);
  }
  for (const count of stemCounts.values()) {
    if (count >= 3) return { valid: false, text: "", reason: "repetitive" };
  }
  // Reject synonym-list dumps (4+ distinct object/kitchenware nouns strung together)
  if (distinctObjectNouns.size >= 4) {
    return { valid: false, text: "", reason: "synonym_list" };
  }
  const slashOrCommaParts = text.split(/[,/]/).map((s) => s.trim()).filter(Boolean);
  if (slashOrCommaParts.length >= 4 && slashOrCommaParts.every((p) => p.split(/\s+/).length <= 2)) {
    return { valid: false, text: "", reason: "synonym_list" };
  }
  return { valid: true, text, reason: null };
}

// Property order is deliberate: generating `sceneSummary` FIRST anchors the 2B VLM visually before emitting utensils & ingredients.
export const VISION_JSON_SCHEMA = {
  type: "object",
  required: ["sceneSummary", "utensils", "ingredients", "textEvidence", "actions", "stage"],
  properties: {
    sceneSummary: { type: "string" },
    utensils: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "visibility", "confidence", "visualEvidence"],
        properties: {
          name: { type: "string" },
          visibility: { type: "string", enum: ["clearly_visible", "partially_visible", "uncertain"] },
          confidence: { type: "number" },
          visualEvidence: { type: "string" }
        }
      }
    },
    ingredients: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "visibility", "evidenceSource", "confidence", "visualEvidence"],
        properties: {
          name: { type: "string" },
          visibility: { type: "string", enum: ["clearly_visible", "partially_visible", "uncertain"] },
          evidenceSource: { type: "string", enum: ["visual", "text_only"] },
          confidence: { type: "number" },
          visualEvidence: { type: "string" }
        }
      }
    },
    textEvidence: {
      type: "array",
      items: {
        type: "object",
        required: ["text", "source"],
        properties: {
          text: { type: "string" },
          source: { type: "string", enum: ["caption_overlay", "packaging_label"] }
        }
      }
    },
    actions: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "evidenceType", "confidence", "visualEvidence"],
        properties: {
          name: {
            type: "string",
            enum: ["chopping", "mixing", "stirring", "frying", "boiling", "grinding", "pouring", "kneading", "rolling_dough", "adding_ingredients", "none"]
          },
          evidenceType: { type: "string", enum: ["temporal_motion", "visible_process", "static_uncertain", "none"] },
          confidence: { type: "number" },
          visualEvidence: { type: "string" }
        }
      }
    },
    stage: {
      type: "object",
      required: ["name", "confidence", "reason"],
      properties: {
        name: { type: "string", enum: ["preparation", "ingredient_addition", "cooking", "mixing", "finishing", "serving"] },
        confidence: { type: "number" },
        reason: { type: "string" }
      }
    }
  }
};

export const DEFAULT_OLLAMA_NUM_PREDICT = 600;
export const DEFAULT_OLLAMA_NUM_CTX = 3072;

export function buildCookingFramePrompt({ timestampFormatted = "00:00.0", prevTimestampFormatted = null, profile = VISION_PROMPT_PROFILE } = {}) {
  const intro = prevTimestampFormatted
    ? `Compare Frame A (${prevTimestampFormatted}) and Frame B (${timestampFormatted}). Report ONLY what is physically visible in Frame B. Never copy objects or text from Frame A into Frame B; use Frame A only to confirm genuine cooking motion in Frame B.`
    : `Inspect ONLY this cooking frame at ${timestampFormatted}.`;

  if (profile === "v4") {
    return `${intro}
Strict grounding rules:
- ingredients (max 4): ONLY edible food physically visible in pixels. Never guess unseen recipe ingredients. Never put cookware/pots/plates here. Put on-screen caption/label words in textEvidence, NOT ingredients. If exact food identity is ambiguous (e.g. pale chopped pieces, yellow oil/ghee), mark visibility="partially_visible" or "uncertain".
- utensils (max 4): ONLY kitchen vessels/tools physically visible. Explicitly check the stove/foreground and distinguish: stove cooking vessel (kadhai, cooking pot, frying pan), serving plate/platter, mixing bowl, handheld tool (metal spoon, wooden spatula, slotted skimmer, rolling pin). Never report implied/off-screen utensils or hands.
- textEvidence (max 3): Exact text printed in the image; return [] if NO text is printed. Never copy prompt words or timestamps.
- actions (max 1): Active cooking motion visibly happening now (stirring, frying, pouring, chopping, mixing, boiling, kneading), or "none" when holding/displaying/static.
- stage: "serving" when holding/showing finished dish; "ingredient_addition" when tipping/adding food or spice into vessel; "cooking" when actively heating/stirring/frying on stove; "preparation" when shaping/chopping raw food.
- visualEvidence (REQUIRED on every item): One short 3-8 word phrase describing where/how it looks in the image. NEVER leave empty and NEVER list synonyms.
- confidence: decimal 0.0 to 1.0 (use <=0.55 for partially_visible/uncertain).`;
  }

  return `${intro}
Strict grounding rules:
- sceneSummary: 1 short factual sentence describing visible vessels, food, and what the cook is doing in this frame.
- utensils (max 4): List EVERY physically visible kitchen vessel/tool seen in your summary using concrete object names (e.g. kadhai, cooking pot, frying pan, serving platter, black plate, mixing bowl, rolling pin, marble board, wooden spatula, metal spoon, slotted skimmer). Never write category headers like "stove cookware" or "handheld tools". Never list implied/off-screen utensils or hands.
- ingredients (max 4): ONLY physically visible edible food. Never guess unseen recipe ingredients. Put caption/label words in textEvidence, NOT ingredients. When white crumbles/grated bits are sprinkled onto cooked filling, distinguish grated cheese/paneer from chopped onions (use visibility="partially_visible" or "uncertain" if ambiguous). In deep-frying over a flame, identify "frying oil" and "fried bread puff" rather than "white liquid" or "paste".
- textEvidence (max 3): Exact text printed in the image; return [] if NO text is printed. Never copy prompt words or timestamps.
- actions (max 1): Active cooking motion happening now (frying, stirring, mixing, rolling_dough, adding_ingredients, chopping, boiling, pouring, kneading, grinding) or "none". Camera zoom-out, framing shift, or holding/lowering a serving platter is NOT cooking motion — return "none".
- stage: "serving" when holding/showing finished dish on platter; "ingredient_addition" when adding/sprinkling food or spice; "cooking" when heating/stirring/frying over stove; "preparation" when rolling/cutting bread or prepping raw food.
- visualEvidence (REQUIRED on every item): One short 3-8 word phrase describing how/where it appears in the image. NEVER empty, NEVER a synonym list.
- confidence: decimal 0.0 to 1.0 (use <=0.55 for partially_visible/uncertain).`;
}

export const COOKING_FRAME_PROMPT = buildCookingFramePrompt();

function clampConfidence(val, fallback = 0.65, maxCap = 0.82) {
  let n = Number(val);
  if (!Number.isFinite(n)) return Math.min(fallback, maxCap);
  // Some small VLMs occasionally emit 0-100 percentages (e.g. 85, 100) instead of 0.0-1.0 decimals.
  if (n >= 5 && n <= 100) n = n / 100;
  return Number(Math.max(0.05, Math.min(maxCap, n)).toFixed(2));
}

function normalizeVisibility(raw) {
  const key = String(raw || "clearly_visible").trim().toLowerCase().replace(/\s+/g, "_");
  const legacy = VISIBILITY_TO_LEGACY[key] || (ALLOWED_VISIBILITY.has(key) ? key : "clear");
  return { visibility: legacy, visibilityState: LEGACY_TO_VISIBILITY_STATE[legacy] };
}

function bandForVisibility(visibilityState) {
  return CERTAINTY_CAPS[visibilityState] || CERTAINTY_CAPS.uncertain;
}

// Enforce strict consistency between visibilityState, confidence, confidenceBand, and isAmbiguous.
export function enforceCertaintyConsistency({ visibilityState, confidence, isTextOnly = false }) {
  if (isTextOnly) {
    const cap = CERTAINTY_CAPS.text_only;
    return {
      visibility: "ambiguous",
      visibilityState: "uncertain",
      confidence: clampConfidence(confidence, cap.fallback, cap.max),
      confidenceBand: "text_only",
      isAmbiguous: true,
      confidenceCalibrated: false
    };
  }
  let state = visibilityState;
  const initialCap = bandForVisibility(state);
  let conf = clampConfidence(confidence, initialCap.fallback, initialCap.max);
  if (state === "clearly_visible" && conf <= 0.62) {
    state = conf <= 0.45 ? "uncertain" : "partially_visible";
  }
  if (state === "partially_visible" && conf <= 0.42) {
    state = "uncertain";
  }
  const finalCap = bandForVisibility(state);
  conf = Math.min(conf, finalCap.max);
  return {
    visibility: VISIBILITY_TO_LEGACY[state] || "ambiguous",
    visibilityState: state,
    confidence: conf,
    confidenceBand: finalCap.band,
    isAmbiguous: state !== "clearly_visible",
    confidenceCalibrated: false
  };
}

export function extractJsonObject(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function normalizeVisionOutput(
  parsed,
  {
    provider,
    modelId,
    modelVersion = null,
    latencyMs,
    temporalContextUsed = false,
    rawFinishReason = null,
    tokenLimit = null,
    evalCount = null
  }
) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    if (rawFinishReason === "length") {
      const err = new Error(
        `Model ${modelId} output truncated at token limit (${tokenLimit || "default"}) before completing valid JSON`
      );
      err.code = "AI_OUTPUT_TRUNCATED";
      throw err;
    }
    const err = new Error(`Model ${modelId} returned non-JSON or unparseable vision output`);
    err.code = "AI_PARSE_FAILED";
    throw err;
  }

  const hasValidStructure =
    Array.isArray(parsed.ingredients) &&
    Array.isArray(parsed.utensils) &&
    (Array.isArray(parsed.actions) || (parsed.action && typeof parsed.action === "object")) &&
    typeof (parsed.sceneSummary ?? parsed.summary) === "string";

  if (!hasValidStructure) {
    const err = new Error(
      `Model ${modelId} returned incomplete vision JSON missing required fields` +
      (rawFinishReason === "length" ? ` (truncated at ${tokenLimit || "token limit"})` : "")
    );
    err.code = rawFinishReason === "length" ? "AI_OUTPUT_TRUNCATED" : "AI_INCOMPLETE_OUTPUT";
    throw err;
  }

  const textEvidenceMap = new Map();
  const addTextEvidence = (rawText, source = "caption_overlay", rawConf = 0.45) => {
    const clean = String(rawText || "").trim();
    if (clean.length < 2 || clean.length > 40) return;
    if (PROMPT_ECHO_TEXT_RE.test(clean) || STUTTER_RE.test(clean)) return;
    const key = clean.toLowerCase();
    if (textEvidenceMap.has(key)) return;
    const cap = CERTAINTY_CAPS.text_only;
    textEvidenceMap.set(key, {
      text: clean,
      name: key,
      source: source === "packaging_label" ? "packaging_label" : "caption_overlay",
      evidenceBasis: "text_only",
      visibility: "ambiguous",
      visibilityState: "uncertain",
      isAmbiguous: true,
      confidence: clampConfidence(rawConf, cap.fallback, cap.max),
      confidenceBand: cap.band,
      confidenceCalibrated: false,
      visualEvidence: source === "packaging_label" ? `packaging label text: "${clean}"` : `on-screen caption text: "${clean}"`
    });
  };

  for (const t of (Array.isArray(parsed.textEvidence) ? parsed.textEvidence : []).slice(0, 5)) {
    if (t && typeof t.text === "string") addTextEvidence(t.text, t.source, t.confidence);
  }

  const reclassifiedUtensils = [];
  const ingredients = [];
  for (const i of (Array.isArray(parsed.ingredients) ? parsed.ingredients : []).slice(0, 6)) {
    if (!i || typeof i.name !== "string" || i.name.trim().length < 2) continue;
    const name = i.name.trim().toLowerCase();
    const rawEvidence = String(i.visualEvidence || i.evidence || "").trim();
    const rawBasis = String(i.evidenceSource || i.evidenceBasis || "visual").trim().toLowerCase();

    // Never emit implied or recipe-guessed ingredients that are not visibly present.
    if (rawBasis === "inferred" || IMPLIED_OR_UNSEEN_RE.test(name) || IMPLIED_OR_UNSEEN_RE.test(rawEvidence)) {
      continue;
    }

    // Reclassify cookware/vessels mistakenly placed in ingredients into utensils (if directly visible).
    if (UTENSIL_NOUN_RE.test(name) && !NON_UTENSIL_TERMS.test(name)) {
      reclassifiedUtensils.push({
        name,
        visibility: i.visibility || "partially_visible",
        confidence: i.confidence,
        visualEvidence: rawEvidence
      });
      continue;
    }

    // Separate text/label-only detections from visual ingredient confirmations.
    const hasPhysicalCue = PHYSICAL_FOOD_CUE_RE.test(rawEvidence);
    const isTextOnly =
      (rawBasis === "text_only" && !hasPhysicalCue) ||
      (TEXT_ONLY_EVIDENCE_RE.test(rawEvidence) && !hasPhysicalCue) ||
      (!rawEvidence && textEvidenceMap.has(name));
    if (isTextOnly) {
      addTextEvidence(i.name.trim(), /packag|jar|bottle|label/i.test(rawEvidence) ? "packaging_label" : "caption_overlay", i.confidence);
      continue;
    }

    const evCheck = validateVisualEvidence(rawEvidence);
    if (!evCheck.valid) continue;
    const evidence = evCheck.text;

    let { visibilityState } = normalizeVisibility(i.visibility);
    // Unverified white-powder claims, generic visual food labels, or ambiguous pale/white chopped pieces cannot be clearly_visible.
    if (UNVERIFIED_POWDER_NAME_RE.test(name) && (VAGUE_POWDER_EVIDENCE_RE.test(evidence) || !evidence)) {
      visibilityState = "uncertain";
    } else if (GENERIC_UNCERTAIN_FOOD_RE.test(name)) {
      visibilityState = "uncertain";
    } else if (AMBIGUOUS_CHUNK_EVIDENCE_RE.test(evidence) && visibilityState === "clearly_visible") {
      visibilityState = "partially_visible";
    }

    const rawModelConfidence = Number.isFinite(Number(i.confidence))
      ? Number((Number(i.confidence) >= 5 && Number(i.confidence) <= 100 ? Number(i.confidence) / 100 : Number(i.confidence)).toFixed(2))
      : null;
    const certainty = enforceCertaintyConsistency({ visibilityState, confidence: i.confidence });

    ingredients.push({
      name,
      visibility: certainty.visibility,
      visibilityState: certainty.visibilityState,
      evidenceBasis: certainty.visibilityState === "clearly_visible" ? "direct_visual" : "partial_visual",
      isAmbiguous: certainty.isAmbiguous,
      approxQuantity: typeof i.approxQuantity === "string" && i.approxQuantity.trim() && i.approxQuantity.trim().toLowerCase() !== "null"
        ? i.approxQuantity.trim()
        : null,
      confidence: certainty.confidence,
      rawModelConfidence,
      confidenceBand: certainty.confidenceBand,
      confidenceCalibrated: false,
      visualEvidence: evidence
    });
  }

  const utensilSeen = new Set();
  const utensils = [];
  const rawUtensils = [
    ...(Array.isArray(parsed.utensils) ? parsed.utensils : []),
    ...reclassifiedUtensils
  ];
  for (const u of rawUtensils) {
    if (!u || typeof u.name !== "string" || u.name.trim().length < 2) continue;
    const rawEvidence = String(u.visualEvidence || u.evidence || "").trim();
    const name = resolveConcreteUtensilName(u.name, rawEvidence);
    if (name.length < 2) continue;
    const rawBasis = String(u.evidenceBasis || "direct_visual").trim().toLowerCase();

    // Strip hands/body parts and drop any implied, assumed, off-screen, or malformed-evidence utensils.
    if (NON_UTENSIL_TERMS.test(name)) continue;
    if (rawBasis === "implied" || IMPLIED_OR_UNSEEN_RE.test(name) || IMPLIED_OR_UNSEEN_RE.test(rawEvidence)) continue;
    const evCheck = validateVisualEvidence(rawEvidence);
    if (!evCheck.valid) continue;
    if (utensilSeen.has(name)) continue;
    utensilSeen.add(name);

    const { visibilityState } = normalizeVisibility(u.visibility);
    const rawModelConfidence = Number.isFinite(Number(u.confidence))
      ? Number((Number(u.confidence) >= 5 && Number(u.confidence) <= 100 ? Number(u.confidence) / 100 : Number(u.confidence)).toFixed(2))
      : null;
    const certainty = enforceCertaintyConsistency({ visibilityState, confidence: u.confidence });

    utensils.push({
      name,
      visibility: certainty.visibility,
      visibilityState: certainty.visibilityState,
      evidenceBasis: certainty.visibilityState === "clearly_visible" ? "direct_visual" : "partial_visual",
      isAmbiguous: certainty.isAmbiguous,
      confidence: certainty.confidence,
      rawModelConfidence,
      confidenceBand: certainty.confidenceBand,
      confidenceCalibrated: false,
      visualEvidence: evCheck.text
    });
    if (utensils.length >= 5) break;
  }

  const sceneSummary = String(parsed.sceneSummary || parsed.summary || "").trim().slice(0, 260);
  const allUtensilAndSummaryText = `${utensils.map((u) => `${u.name} ${u.visualEvidence}`).join(" ")} ${ingredients.map((i) => i.visualEvidence).join(" ")} ${sceneSummary}`;
  const hasStoveOrStirTool = STOVE_OR_STIR_TOOL_RE.test(allUtensilAndSummaryText);
  const isPlatterShowcase = PLATTER_SHOWCASE_RE.test(allUtensilAndSummaryText) && !hasStoveOrStirTool;

  const rawActions = Array.isArray(parsed.actions)
    ? parsed.actions
    : (parsed.action && typeof parsed.action === "object" ? [parsed.action] : []);

  const actions = rawActions
    .filter((a) => a && typeof a.name === "string" && a.name.trim())
    .map((a) => {
      const rawNorm = a.name.trim().toLowerCase().replace(/\s+/g, "_");
      const mapped = ACTION_SYNONYMS[rawNorm] || rawNorm;
      const rawEvType = String(a.evidenceType || (temporalContextUsed ? "temporal_motion" : "visible_process")).trim().toLowerCase();
      const evidenceType = ALLOWED_ACTION_EVIDENCE_TYPES.has(rawEvType) ? rawEvType : "visible_process";
      const evCheck = validateVisualEvidence(a.visualEvidence || a.evidence);
      const maxCap = evidenceType === "temporal_motion" ? 0.82 : 0.72;
      const conf = clampConfidence(a.confidence, 0.58, maxCap);
      const certainty = enforceCertaintyConsistency({
        visibilityState: conf >= 0.65 ? "clearly_visible" : "partially_visible",
        confidence: conf
      });
      return {
        name: ALLOWED_ACTIONS.has(mapped) ? mapped : "none",
        rawAction: rawNorm,
        evidenceType,
        temporalContextUsed,
        visibility: certainty.visibility,
        visibilityState: certainty.visibilityState,
        isAmbiguous: certainty.isAmbiguous,
        confidence: certainty.confidence,
        confidenceBand: certainty.confidenceBand,
        confidenceCalibrated: false,
        visualEvidence: evCheck.valid ? evCheck.text : "",
        evidenceValid: evCheck.valid
      };
    })
    // Honesty guard: drop static_uncertain, low-confidence (< 0.55), missing evidence, and camera-zoom platter false stirring.
    .filter((a) => {
      if (a.name === "none" || a.evidenceType === "static_uncertain" || a.confidence < 0.55 || !a.evidenceValid) return false;
      if ((a.name === "stirring" || a.name === "mixing" || a.name === "frying" || a.name === "boiling") && isPlatterShowcase) {
        return false;
      }
      return true;
    })
    .map(({ evidenceValid, ...rest }) => rest)
    .slice(0, 3);

  let rawStageName = String(parsed.stage?.name || "").trim().toLowerCase().replace(/\s+/g, "_");
  const stageReason = String(parsed.stage?.reason || "").trim().slice(0, 200);
  // Correct finished-dish showcase frames mislabeled as preparation/cooking when no stove/cooking motion is present.
  if (actions.length === 0 && (SERVING_STAGE_CUE_RE.test(stageReason) || isPlatterShowcase)) {
    rawStageName = "serving";
  }
  const stage = ALLOWED_STAGES.has(rawStageName)
    ? {
        name: rawStageName,
        confidence: clampConfidence(parsed.stage?.confidence, 0.65, 0.82),
        confidenceBand: "high",
        confidenceCalibrated: false,
        reason: stageReason
      }
    : null;

  return {
    provider,
    modelId,
    modelVersion: modelVersion || modelId,
    latencyMs,
    temporalContextUsed,
    provenanceClass: "model_prediction",
    confidenceCalibrated: false,
    ingredients,
    utensils,
    textEvidence: [...textEvidenceMap.values()],
    actions,
    stage,
    sceneSummary,
    ...(evalCount !== null && evalCount !== undefined ? { evalCount } : {}),
    ...(rawFinishReason ? { finishReason: rawFinishReason } : {})
  };
}

export function createOllamaVlmProvider({
  baseUrl = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434",
  model = process.env.OLLAMA_VISION_MODEL || "qwen3.5:2b",
  numPredict = Number(process.env.OLLAMA_NUM_PREDICT) || DEFAULT_OLLAMA_NUM_PREDICT,
  numCtx = Number(process.env.OLLAMA_NUM_CTX) || DEFAULT_OLLAMA_NUM_CTX,
  fetchImpl = globalThis.fetch
} = {}) {
  const cleanBase = String(baseUrl).replace(/\/+$/, "");

  return {
    id: "ollama_vlm",
    name: "Local Ollama Vision-Language Model",
    modelId: model,
    modelVersion: `${model} (Ollama Q8_0 + CLIP-331M)`,
    costTier: "free_local",
    supportsTemporalMultiFrame: true,
    async checkAvailability() {
      try {
        const res = await fetchImpl(`${cleanBase}/api/tags`, { signal: AbortSignal.timeout(4000) });
        if (!res.ok) return { available: false, reason: `Ollama returned HTTP ${res.status}`, modelId: model };
        const json = await res.json();
        const foundObj = (json.models || []).find((m) => m.name === model || m.name.startsWith(`${model}:`));
        if (!foundObj) {
          return {
            available: false,
            modelId: model,
            installedModels: (json.models || []).map((m) => m.name),
            reason: `Vision model "${model}" is not pulled in Ollama. Run: ollama pull ${model}`
          };
        }
        const quant = foundObj.details?.quantization_level || "Q8_0";
        return {
          available: true,
          modelId: foundObj.name,
          modelVersion: `${foundObj.name} (${quant}, ${foundObj.details?.parameter_size || "2B"})`,
          baseUrl: cleanBase,
          installedModels: (json.models || []).map((m) => m.name)
        };
      } catch (err) {
        return {
          available: false,
          modelId: model,
          reason: `Ollama daemon unreachable at ${cleanBase} (${err.message}). Start Ollama locally to run free vision inference.`
        };
      }
    },

    async analyzeFrame({ imageBuffer, prevImageBuffer = null, timestampFormatted = "00:00.0", prevTimestampFormatted = null }) {
      const t0 = Date.now();
      const temporalContextUsed = Boolean(prevImageBuffer);
      const images = temporalContextUsed
        ? [Buffer.from(prevImageBuffer).toString("base64"), Buffer.from(imageBuffer).toString("base64")]
        : [Buffer.from(imageBuffer).toString("base64")];
      const prompt = buildCookingFramePrompt({ timestampFormatted, prevTimestampFormatted: temporalContextUsed ? prevTimestampFormatted : null });

      let res;
      try {
        res = await fetchImpl(`${cleanBase}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(180000),
          body: JSON.stringify({
            model,
            stream: false,
            think: false,
            format: VISION_JSON_SCHEMA,
            keep_alive: "10m",
            options: { temperature: 0.1, repeat_penalty: 1.12, num_ctx: numCtx, num_predict: numPredict },
            messages: [{ role: "user", content: prompt, images }]
          })
        });
      } catch (err) {
        const e = new Error(`Ollama inference request failed: ${err.message}`);
        e.code = "AI_PROVIDER_UNAVAILABLE";
        throw e;
      }

      if (!res.ok) {
        const bodyTxt = await res.text().catch(() => "");
        const e = new Error(`Ollama returned HTTP ${res.status}: ${bodyTxt.slice(0, 160)}`);
        e.code = "AI_INFERENCE_FAILED";
        throw e;
      }

      const data = await res.json();
      const parsed = extractJsonObject(data.message?.content);
      return normalizeVisionOutput(parsed, {
        provider: "ollama_vlm",
        modelId: model,
        modelVersion: `${model} (Ollama Q8_0 + CLIP-331M)`,
        latencyMs: Date.now() - t0,
        temporalContextUsed,
        rawFinishReason: data.done_reason || null,
        tokenLimit: numPredict,
        evalCount: Number.isFinite(data.eval_count) ? data.eval_count : null
      });
    }
  };
}

export function createNemotronOmniProvider({
  apiUrl = process.env.NEMOTRON_API_URL || "",
  apiKey = process.env.NEMOTRON_API_KEY || "",
  model = process.env.NEMOTRON_MODEL || "nvidia/Nemotron-3-Nano-Omni-30B-A3B-Reasoning-BF16",
  fetchImpl = globalThis.fetch
} = {}) {
  return {
    id: "nemotron_omni",
    name: "NVIDIA Nemotron 3 Nano Omni (OpenAI-Compatible vLLM / NIM)",
    modelId: model,
    modelVersion: model,
    costTier: "external_or_gpu_required",
    supportsTemporalMultiFrame: true,
    async checkAvailability() {
      if (!apiUrl) {
        return {
          available: false,
          modelId: model,
          reason:
            "NVIDIA Nemotron 3 Nano Omni (~31.6B MoE, 21-62 GB RAM/VRAM) cannot load on 8 GB Mac M1 locally, " +
            "and no NEMOTRON_API_URL (vLLM / NIM endpoint) is configured."
        };
      }
      return { available: true, modelId: model, modelVersion: model, apiUrl };
    },

    async analyzeFrame({ imageBuffer, prevImageBuffer = null, mimeType = "image/jpeg", timestampFormatted = "00:00.0", prevTimestampFormatted = null }) {
      if (!apiUrl) {
        const e = new Error("NEMOTRON_API_URL is not configured");
        e.code = "AI_PROVIDER_UNAVAILABLE";
        throw e;
      }
      const t0 = Date.now();
      const temporalContextUsed = Boolean(prevImageBuffer);
      const prompt = buildCookingFramePrompt({ timestampFormatted, prevTimestampFormatted: temporalContextUsed ? prevTimestampFormatted : null });
      const content = [{ type: "text", text: prompt }];
      if (temporalContextUsed) {
        content.push({ type: "image_url", image_url: { url: `data:${mimeType};base64,${Buffer.from(prevImageBuffer).toString("base64")}` } });
      }
      content.push({ type: "image_url", image_url: { url: `data:${mimeType};base64,${Buffer.from(imageBuffer).toString("base64")}` } });

      const headers = { "Content-Type": "application/json" };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      let res;
      try {
        res = await fetchImpl(apiUrl, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(90000),
          body: JSON.stringify({
            model,
            temperature: 0.1,
            max_tokens: 640,
            response_format: { type: "json_object" },
            messages: [{ role: "user", content }]
          })
        });
      } catch (err) {
        const e = new Error(`Nemotron endpoint unreachable: ${err.message}`);
        e.code = "AI_PROVIDER_UNAVAILABLE";
        throw e;
      }

      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        const e = new Error(`Nemotron endpoint returned HTTP ${res.status}: ${txt.slice(0, 160)}`);
        e.code = "AI_INFERENCE_FAILED";
        throw e;
      }

      const data = await res.json();
      const rawContent = data.choices?.[0]?.message?.content || "";
      const parsed = extractJsonObject(rawContent);
      return normalizeVisionOutput(parsed, {
        provider: "nemotron_omni",
        modelId: model,
        modelVersion: model,
        latencyMs: Date.now() - t0,
        temporalContextUsed,
        rawFinishReason: data.choices?.[0]?.finish_reason || null,
        tokenLimit: 640
      });
    }
  };
}

export function createVisionProviderRegistry({ env = process.env, fetchImpl = globalThis.fetch, customProviders = null } = {}) {
  const providers = customProviders || {
    nemotron_omni: createNemotronOmniProvider({
      apiUrl: env.NEMOTRON_API_URL || "",
      apiKey: env.NEMOTRON_API_KEY || "",
      model: env.NEMOTRON_MODEL || "nvidia/Nemotron-3-Nano-Omni-30B-A3B-Reasoning-BF16",
      fetchImpl
    }),
    ollama_vlm: createOllamaVlmProvider({
      baseUrl: env.OLLAMA_BASE_URL || "http://127.0.0.1:11434",
      model: env.OLLAMA_VISION_MODEL || "qwen3.5:2b",
      fetchImpl
    })
  };

  return {
    getProvider(id) {
      return providers[id] || null;
    },

    async inspectAll() {
      const out = {};
      for (const [id, p] of Object.entries(providers)) {
        const status = await p.checkAvailability();
        out[id] = { id, name: p.name, modelId: status.modelId || p.modelId, modelVersion: status.modelVersion || p.modelVersion || p.modelId, costTier: p.costTier, supportsTemporalMultiFrame: Boolean(p.supportsTemporalMultiFrame), ...status };
      }
      return out;
    },

    async resolveProvider(preferredId = "auto") {
      if (preferredId && preferredId !== "auto") {
        const p = providers[preferredId];
        if (!p) {
          const e = new Error(`Unknown vision provider: ${preferredId}`);
          e.code = "AI_PROVIDER_UNAVAILABLE";
          throw e;
        }
        const st = await p.checkAvailability();
        if (!st.available) {
          const e = new Error(st.reason || `Provider ${preferredId} is unavailable`);
          e.code = "AI_PROVIDER_UNAVAILABLE";
          throw e;
        }
        return p;
      }

      const order = ["nemotron_omni", "ollama_vlm", ...Object.keys(providers).filter((k) => k !== "nemotron_omni" && k !== "ollama_vlm")];
      const reasons = [];
      for (const id of order) {
        const p = providers[id];
        if (!p) continue;
        const st = await p.checkAvailability();
        if (st.available) return p;
        reasons.push(`${id}: ${st.reason || "unavailable"}`);
      }

      const e = new Error(`No AI vision provider is currently available (${reasons.join(" | ")})`);
      e.code = "AI_PROVIDER_UNAVAILABLE";
      throw e;
    }
  };
}
