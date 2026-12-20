import { GESTURE_SPECS } from "../data/gestureCatalog.mjs";
import { stripDbKeys } from "../db/index.mjs";
import { ValidationError } from "../lib/errors.mjs";
import { assertValid, validateNumber, validateString } from "../lib/validate.mjs";

const DEFAULT_FLAVOR_PROFILE = {
  spiceTolerance: 50,
  saltPreference: 50,
  tanginess: 50,
  richness: 50,
  sweetness: 50,
  aromaFocus: 50
};

function clampScore(val) {
  return Math.round(Math.min(100, Math.max(0, val)));
}

export function computeDnaFromHistory({ sessions = [], rescues = [], existing = null }) {
  const completed = sessions.filter((s) => s.status === "completed");
  const totalSessions = sessions.length;

  // Base flavor scores from completed session ratings (1-5 -> 0-100 scale) blended with manual overrides
  const ratingMap = {
    spiceTolerance: "spice",
    saltPreference: "salt",
    tanginess: "tanginess",
    richness: "richness",
    sweetness: "sweetness",
    aromaFocus: "aroma"
  };

  const flavorProfile = { ...DEFAULT_FLAVOR_PROFILE };
  for (const [dnaKey, ratingKey] of Object.entries(ratingMap)) {
    const vals = completed
      .map((s) => s.ratings?.[ratingKey])
      .filter((n) => typeof n === "number" && Number.isFinite(n));

    let score = existing?.manualPreferences?.[dnaKey] ?? DEFAULT_FLAVOR_PROFILE[dnaKey];
    if (vals.length > 0) {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      const fromSessions = ((avg - 1) / 4) * 100;
      score = existing?.manualPreferences?.[dnaKey] !== undefined
        ? fromSessions * 0.7 + existing.manualPreferences[dnaKey] * 0.3
        : fromSessions;
    }

    // Refine with explicit cooking deviations (e.g. frequently adding more chili/salt)
    const relevantDevs = completed.flatMap((s) => s.deviations || []);
    if (dnaKey === "spiceTolerance") {
      for (const d of relevantDevs) {
        if (/chili|mirch|pepper|spice/i.test(d.ingredient || "")) {
          if (d.direction === "more") score += 4;
          if (d.direction === "less") score -= 4;
        }
      }
    } else if (dnaKey === "saltPreference") {
      for (const d of relevantDevs) {
        if (/salt|namak/i.test(d.ingredient || "")) {
          if (d.direction === "more") score += 4;
          if (d.direction === "less") score -= 4;
        }
      }
    }
    flavorProfile[dnaKey] = clampScore(score);
  }

  // Timing delta: positive means cook takes longer than recipe estimate; negative means faster
  const timingDeltas = completed
    .filter((s) => s.expectedDurationSec > 0 && s.actualDurationSec > 0)
    .map((s) => ((s.actualDurationSec - s.expectedDurationSec) / s.expectedDurationSec) * 100);

  const avgTimingDeltaPct = timingDeltas.length > 0
    ? Number((timingDeltas.reduce((a, b) => a + b, 0) / timingDeltas.length).toFixed(1))
    : 0;

  // Improvisation index (0-100): ratio of freestyle sessions + deviations per session
  const freestyleCount = completed.filter((s) => !s.recipeId).length;
  const totalDeviations = completed.reduce((sum, s) => sum + (s.deviations?.length || 0), 0);
  const improvisationIndex = completed.length > 0
    ? clampScore(((freestyleCount / completed.length) * 50) + Math.min(50, (totalDeviations / completed.length) * 20))
    : 25;

  // Consistency score based on overall rating stability
  const overallRatings = completed
    .map((s) => s.ratings?.overall)
    .filter((n) => typeof n === "number");
  const avgOverallRating = overallRatings.length > 0
    ? Number((overallRatings.reduce((a, b) => a + b, 0) / overallRatings.length).toFixed(2))
    : null;

  // Top cuisines & dish types
  const cuisineCounts = {};
  const dishCounts = {};
  for (const s of completed) {
    if (s.cuisine) cuisineCounts[s.cuisine] = (cuisineCounts[s.cuisine] || 0) + 1;
    if (s.dishType) dishCounts[s.dishType] = (dishCounts[s.dishType] || 0) + 1;
  }
  const topCuisines = Object.entries(cuisineCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));
  const topDishTypes = Object.entries(dishCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  // Rescue success rate
  const ratedRescues = rescues.filter((r) => typeof r.worked === "boolean");
  const rescueSuccessRate = ratedRescues.length > 0
    ? Number(((ratedRescues.filter((r) => r.worked).length / ratedRescues.length) * 100).toFixed(1))
    : null;

  // Derive human cooking archetype
  let archetype = "Emerging Andaaz Cook";
  if (completed.length >= 3) {
    if (improvisationIndex >= 65) archetype = "Intuitive Improviser (Pukka Andaaz)";
    else if (avgTimingDeltaPct > 12) archetype = "Patient Slow-Bhunai Specialist";
    else if (avgTimingDeltaPct < -12) archetype = "Fast Flame Tactician";
    else archetype = "Balanced Home Master";
  }

  return {
    archetype,
    flavorProfile,
    tendencies: {
      avgTimingDeltaPct,
      improvisationIndex,
      preferredHeatStyle: avgTimingDeltaPct > 10 ? "slow_simmer" : avgTimingDeltaPct < -10 ? "high_quick" : "balanced",
      avgOverallRating,
      rescueSuccessRate
    },
    stats: {
      totalSessions,
      completedSessions: completed.length,
      totalRescues: rescues.length,
      topCuisines,
      topDishTypes
    },
    gestureCalibrations: existing?.gestureCalibrations || {},
    manualPreferences: existing?.manualPreferences || {}
  };
}

export function createCookingDnaModule({ store, config }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  async function recompute(userId) {
    const [sessions, rescues, existing] = await Promise.all([
      store.queryByPk(`USER#${userId}`, { skPrefix: "SESSION#", limit: 500 }),
      store.queryByPk(`USER#${userId}`, { skPrefix: "RESCUE#", limit: 500 }),
      store.getItem(`USER#${userId}`, "COOKING_DNA")
    ]);

    const computed = computeDnaFromHistory({ sessions, rescues, existing });
    const now = new Date().toISOString();
    const record = {
      [pkAttr]: `USER#${userId}`,
      [skAttr]: "COOKING_DNA",
      entityType: "COOKING_DNA",
      userId,
      ...computed,
      computedAt: now,
      updatedAt: now
    };
    await store.putItem(record);
    return stripDbKeys(record, pkAttr, skAttr);
  }

  return {
    recompute,

    async get(userId) {
      const existing = await store.getItem(`USER#${userId}`, "COOKING_DNA");
      if (existing) return stripDbKeys(existing, pkAttr, skAttr);
      return recompute(userId);
    },

    async updatePreferences(userId, body) {
      const prefs = assertValid({
        spiceTolerance: validateNumber(body.spiceTolerance, "spiceTolerance", { min: 0, max: 100 }),
        saltPreference: validateNumber(body.saltPreference, "saltPreference", { min: 0, max: 100 }),
        tanginess: validateNumber(body.tanginess, "tanginess", { min: 0, max: 100 }),
        richness: validateNumber(body.richness, "richness", { min: 0, max: 100 }),
        sweetness: validateNumber(body.sweetness, "sweetness", { min: 0, max: 100 }),
        aromaFocus: validateNumber(body.aromaFocus, "aromaFocus", { min: 0, max: 100 })
      });

      const existing = (await store.getItem(`USER#${userId}`, "COOKING_DNA")) || {
        [pkAttr]: `USER#${userId}`,
        [skAttr]: "COOKING_DNA",
        entityType: "COOKING_DNA",
        userId
      };

      const merged = {
        ...existing,
        manualPreferences: { ...(existing.manualPreferences || {}), ...prefs },
        updatedAt: new Date().toISOString()
      };
      await store.putItem(merged);
      return recompute(userId);
    },

    async calibrateGesture(userId, body) {
      const data = assertValid({
        gesture: validateString(body.gesture, "gesture", { required: true, max: 40 }),
        measuredGrams: validateNumber(body.measuredGrams, "measuredGrams", { min: 0.1, max: 5000 }),
        expectedGrams: validateNumber(body.expectedGrams, "expectedGrams", { min: 0.1, max: 5000 }),
        multiplier: validateNumber(body.multiplier, "multiplier", { min: 0.5, max: 2.0 })
      });

      if (!GESTURE_SPECS[data.gesture]) {
        throw new ValidationError(
          `Unknown gesture "${data.gesture}". Allowed: ${Object.keys(GESTURE_SPECS).join(", ")}`
        );
      }

      let multiplier = data.multiplier;
      if (multiplier === undefined) {
        if (data.measuredGrams !== undefined && data.expectedGrams !== undefined) {
          multiplier = Math.min(2.0, Math.max(0.5, data.measuredGrams / data.expectedGrams));
        } else {
          throw new ValidationError("Provide either multiplier or both measuredGrams and expectedGrams");
        }
      }

      const existing = (await store.getItem(`USER#${userId}`, "COOKING_DNA")) || {
        [pkAttr]: `USER#${userId}`,
        [skAttr]: "COOKING_DNA",
        entityType: "COOKING_DNA",
        userId
      };

      const gestureCalibrations = {
        ...(existing.gestureCalibrations || {}),
        [data.gesture]: Number(multiplier.toFixed(3))
      };

      await store.putItem({
        ...existing,
        gestureCalibrations,
        updatedAt: new Date().toISOString()
      });
      return recompute(userId);
    }
  };
}
