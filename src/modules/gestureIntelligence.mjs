import {
  GESTURE_SPECS,
  HAND_SIZE_MULTIPLIERS,
  INGREDIENT_DENSITIES,
  UTENSIL_SPECS,
  FILL_LEVEL_MULTIPLIERS
} from "../data/gestureCatalog.mjs";
import { ValidationError } from "../lib/errors.mjs";
import { assertValid, validateString, validateNumber } from "../lib/validate.mjs";

const INPUT_SOURCES = ["manual_entry", "client_landmark_estimate", "calibrated_scale"];
const EVIDENCE_QUALITIES = ["high", "medium", "low"];

export function resolveIngredientDensity(ingredientName = "") {
  const needle = ingredientName.toLowerCase().trim();
  if (!needle) {
    return { key: "generic", gPerMl: 0.75, state: "unknown", matched: false };
  }
  for (const [key, spec] of Object.entries(INGREDIENT_DENSITIES)) {
    if (key === needle || key.replace(/_/g, " ") === needle) {
      return { key, ...spec, matched: true };
    }
    if (spec.aliases.some((alias) => needle.includes(alias) || alias.includes(needle))) {
      return { key, ...spec, matched: true };
    }
  }
  if (needle.includes("powder") || needle.includes("masala")) {
    return { key: "generic_spice_powder", gPerMl: 0.52, state: "powder", matched: false };
  }
  if (needle.includes("oil") || needle.includes("ghee") || needle.includes("juice") || needle.includes("water")) {
    return { key: "generic_liquid", gPerMl: 0.95, state: "liquid", matched: false };
  }
  if (needle.includes("leaves") || needle.includes("greens") || needle.includes("spinach") || needle.includes("palak")) {
    return { key: "generic_leafy", gPerMl: 0.25, state: "herb", matched: false };
  }
  return { key: "generic_ingredient", gPerMl: 0.75, state: "unknown", matched: false };
}

// Deterministic physics/density conversion engine with explicit provenance & uncertainty bounds.
// Never pretends a manually entered gesture was visually detected.
export function estimateGestureQuantity({
  gesture,
  ingredient = "salt",
  count = 1,
  handSize = "medium",
  personalMultiplier = 1.0,
  landmarkSpanRatio = null,
  utensil = null,
  fillLevel = "level",
  referenceMeasurement = null,
  inputSource = "manual_entry",
  evidenceQuality = "medium"
}) {
  const spec = GESTURE_SPECS[gesture];
  if (!spec) {
    throw new ValidationError(
      `Unsupported gesture "${gesture}". Supported: ${Object.keys(GESTURE_SPECS).join(", ")}`
    );
  }

  const density = resolveIngredientDensity(ingredient);
  const explanation = [];
  let baseMl = spec.baseVolumeMl;
  let spread = spec.uncertaintyPct;

  explanation.push(`Base gesture "${spec.label}" defaults to ${spec.baseVolumeMl} ml (±${Math.round(spec.uncertaintyPct * 100)}%).`);

  // Optional utensil override when gesture uses a vessel (e.g. katori, vati, ladle)
  const utensilSpec = utensil ? UTENSIL_SPECS[utensil] : null;
  if (utensil && !utensilSpec) {
    throw new ValidationError(
      `Unsupported utensil "${utensil}". Supported: ${Object.keys(UTENSIL_SPECS).join(", ")}`
    );
  }
  if (utensilSpec && utensilSpec.capacityMl && !spec.handScaled) {
    baseMl = utensilSpec.capacityMl;
    spread = Math.min(spread, utensilSpec.uncertaintyPct);
    explanation.push(`Calibrated vessel volume to utensil "${utensilSpec.label}" (${utensilSpec.capacityMl} ml).`);
  }

  const fillFactor = FILL_LEVEL_MULTIPLIERS[fillLevel] || 1.0;
  if (fillLevel && fillLevel !== "level") {
    explanation.push(`Applied "${fillLevel}" fill multiplier (${fillFactor}x).`);
    spread += 0.04;
  }

  // Optional household reference anchor (e.g. "my family steel vati = 120g")
  let refUsed = false;
  if (referenceMeasurement && typeof referenceMeasurement === "object") {
    const refQty = Number(referenceMeasurement.quantity);
    const refUnit = String(referenceMeasurement.unit || "").toLowerCase();
    if (Number.isFinite(refQty) && refQty > 0 && (refUnit === "g" || refUnit === "ml")) {
      baseMl = refUnit === "ml" ? refQty : refQty / density.gPerMl;
      spread = Math.max(0.06, spread * 0.55);
      refUsed = true;
      explanation.push(
        `Anchored to household reference measurement (${refQty}${refUnit}${referenceMeasurement.label ? ` — ${referenceMeasurement.label}` : ""}), tightening uncertainty.`
      );
    }
  }

  const handFactor = spec.handScaled && !refUsed ? (HAND_SIZE_MULTIPLIERS[handSize] || 1.0) : 1.0;
  if (spec.handScaled && !refUsed && handFactor !== 1.0) {
    explanation.push(`Scaled for "${handSize}" hand size (${handFactor}x).`);
  }

  const hasLandmarks = typeof landmarkSpanRatio === "number" && Number.isFinite(landmarkSpanRatio);
  const landmarkFactor = spec.handScaled && hasLandmarks
    ? Math.min(1.45, Math.max(0.65, landmarkSpanRatio))
    : 1.0;
  if (spec.handScaled && hasLandmarks) {
    explanation.push(`Applied client hand-landmark span ratio (${Number(landmarkFactor.toFixed(2))}x).`);
  }

  const calibrationFactor = Math.min(2.0, Math.max(0.5, personalMultiplier || 1.0));
  if (calibrationFactor !== 1.0) {
    explanation.push(`Applied personal Cooking DNA calibration (${Number(calibrationFactor.toFixed(2))}x).`);
    spread = Math.max(0.08, spread * 0.85);
  }

  if (!density.matched) {
    spread += 0.1;
    explanation.push(`Ingredient "${ingredient}" not in exact density table; used fallback "${density.key}" (${density.gPerMl} g/ml), widening uncertainty.`);
  } else {
    explanation.push(`Used bulk density for "${density.key}" (${density.gPerMl} g/ml, ${density.state}).`);
  }

  // Evidence quality adjustment
  if (evidenceQuality === "low") {
    spread += 0.12;
    explanation.push("Evidence quality is low; widened uncertainty range and reduced confidence.");
  } else if (evidenceQuality === "high") {
    spread = Math.max(0.06, spread - 0.03);
  }
  spread = Math.min(0.5, spread);

  const estimatedMl = baseMl * count * fillFactor * handFactor * landmarkFactor * calibrationFactor;
  const estimatedGrams = estimatedMl * density.gPerMl;
  const round2 = (n) => Number(n.toFixed(2));
  const round1 = (n) => Number(n.toFixed(1));
  const estimatedTsp = estimatedMl / 5;
  const estimatedTbsp = estimatedMl / 15;

  const isLiquid = density.state === "liquid";
  const primaryUnit = isLiquid ? "ml" : "g";
  const primaryEstimated = isLiquid ? round1(estimatedMl) : round1(estimatedGrams);
  const primaryMin = isLiquid ? round1(estimatedMl * (1 - spread)) : round1(estimatedGrams * (1 - spread));
  const primaryMax = isLiquid ? round1(estimatedMl * (1 + spread)) : round1(estimatedGrams * (1 + spread));

  // Honest provenance: never mark manual_entry as visually detected!
  const effectiveSource = hasLandmarks && inputSource === "manual_entry"
    ? "client_landmark_estimate"
    : inputSource;
  const visuallyDetected = effectiveSource === "client_landmark_estimate";
  const provenanceClass = effectiveSource === "calibrated_scale"
    ? "observed_fact"
    : effectiveSource === "manual_entry"
      ? "user_entered"
      : "model_prediction";

  let rawConf = (density.matched ? 0.96 : 0.8) - spread;
  if (refUsed) rawConf += 0.08;
  if (evidenceQuality === "low") rawConf -= 0.08;
  const confidence = Number(Math.min(0.95, Math.max(0.25, rawConf)).toFixed(2));
  const confidenceBand = confidence >= 0.75 ? "high" : confidence >= 0.55 ? "medium" : "low";

  return {
    engine: "gesture_physics_density_v2",
    visionInferenceOnServer: false,
    visuallyDetected,
    provenance: {
      provenanceClass,
      inputSource: effectiveSource,
      evidenceQuality,
      calibratedWithUserDna: calibrationFactor !== 1.0,
      referenceAnchored: refUsed
    },
    input: {
      gesture: spec.id,
      gestureLabel: spec.label,
      hindiName: spec.hindiName,
      ingredient,
      count,
      handSize: spec.handScaled ? handSize : "n/a",
      utensil: utensil || null,
      fillLevel,
      personalMultiplier: round2(calibrationFactor),
      landmarkSpanRatio: hasLandmarks ? landmarkSpanRatio : null
    },
    densityProfile: {
      matchedCategory: density.key,
      gPerMl: density.gPerMl,
      state: density.state,
      exactMatch: density.matched
    },
    estimatedQuantity: primaryEstimated,
    unit: primaryUnit,
    uncertaintyRange: {
      min: primaryMin,
      max: primaryMax,
      unit: primaryUnit,
      spreadPct: Math.round(spread * 100)
    },
    estimate: {
      grams: {
        min: round2(estimatedGrams * (1 - spread)),
        estimated: round2(estimatedGrams),
        max: round2(estimatedGrams * (1 + spread))
      },
      milliliters: {
        min: round2(estimatedMl * (1 - spread)),
        estimated: round2(estimatedMl),
        max: round2(estimatedMl * (1 + spread))
      },
      teaspoons: round2(estimatedTsp),
      tablespoons: round2(estimatedTbsp)
    },
    confidence,
    confidenceBand,
    lowConfidence: confidence < 0.55,
    explanation,
    humanSummary: `${count} ${spec.id} of ${ingredient} ≈ ${primaryEstimated}${primaryUnit} (range ${primaryMin}–${primaryMax}${primaryUnit}, confidence ${confidenceBand})`
  };
}

export function createGestureIntelligenceModule({ store }) {
  return {
    listCatalog() {
      return {
        gestures: Object.values(GESTURE_SPECS),
        utensils: UTENSIL_SPECS,
        fillLevels: FILL_LEVEL_MULTIPLIERS,
        handSizes: HAND_SIZE_MULTIPLIERS,
        supportedIngredients: Object.keys(INGREDIENT_DENSITIES)
      };
    },

    async convert(body, user = null) {
      const data = assertValid({
        gesture: validateString(body.gesture, "gesture", { required: true, max: 40 }),
        ingredient: validateString(body.ingredient ?? "salt", "ingredient", { min: 1, max: 100 }),
        count: validateNumber(body.count ?? 1, "count", { min: 0.25, max: 50 }),
        handSize: validateString(body.handSize, "handSize", { enumValues: Object.keys(HAND_SIZE_MULTIPLIERS) }),
        utensil: validateString(body.utensil, "utensil", { enumValues: Object.keys(UTENSIL_SPECS) }),
        fillLevel: validateString(body.fillLevel ?? "level", "fillLevel", {
          enumValues: Object.keys(FILL_LEVEL_MULTIPLIERS)
        }),
        inputSource: validateString(body.inputSource ?? "manual_entry", "inputSource", {
          enumValues: INPUT_SOURCES
        }),
        evidenceQuality: validateString(body.evidenceQuality ?? "medium", "evidenceQuality", {
          enumValues: EVIDENCE_QUALITIES
        }),
        landmarkSpanRatio: validateNumber(body.landmarkSpanRatio, "landmarkSpanRatio", { min: 0.5, max: 2.0 })
      });

      let referenceMeasurement = null;
      if (body.referenceMeasurement !== undefined && body.referenceMeasurement !== null) {
        if (typeof body.referenceMeasurement !== "object" || Array.isArray(body.referenceMeasurement)) {
          throw new ValidationError("referenceMeasurement must be an object with quantity and unit");
        }
        referenceMeasurement = assertValid({
          quantity: validateNumber(body.referenceMeasurement.quantity, "referenceMeasurement.quantity", {
            required: true,
            min: 0.1,
            max: 10000
          }),
          unit: validateString(body.referenceMeasurement.unit, "referenceMeasurement.unit", {
            required: true,
            enumValues: ["g", "ml"]
          }),
          label: validateString(body.referenceMeasurement.label, "referenceMeasurement.label", { max: 80 })
        });
      }

      let handSize = data.handSize || "medium";
      let personalMultiplier = 1.0;

      if (user) {
        const [profile, dna] = await Promise.all([
          store.getItem(`USER#${user.userId}`, "PROFILE"),
          store.getItem(`USER#${user.userId}`, "COOKING_DNA")
        ]);
        if (!data.handSize && profile?.handSize) {
          handSize = profile.handSize;
        }
        if (dna?.gestureCalibrations?.[data.gesture]) {
          personalMultiplier = dna.gestureCalibrations[data.gesture];
        }
      }

      return estimateGestureQuantity({
        gesture: data.gesture,
        ingredient: data.ingredient,
        count: data.count,
        handSize,
        personalMultiplier,
        landmarkSpanRatio: data.landmarkSpanRatio ?? null,
        utensil: data.utensil || null,
        fillLevel: data.fillLevel,
        referenceMeasurement,
        inputSource: data.inputSource,
        evidenceQuality: data.evidenceQuality
      });
    }
  };
}
