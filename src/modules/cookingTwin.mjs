import crypto from "node:crypto";
import { stripDbKeys } from "../db/index.mjs";
import { detectEvidenceConflicts } from "../intelligence/multimodal.mjs";
import { recognizeCookingStage } from "../intelligence/stageRecognition.mjs";
import { ConflictError, ForbiddenError, NotFoundError } from "../lib/errors.mjs";
import { assertValid, validateString, validateNumber, parsePagination } from "../lib/validate.mjs";

const HEAT_RANK = { off: 0, sim: 1, low: 2, medium: 3, medium_high: 4, high: 5 };

function scaleByAffinity(score, sensitivity = 0.35) {
  return Number((1 + ((score - 50) / 50) * sensitivity).toFixed(2));
}

function clamp(val, min = 0, max = 100) {
  return Math.round(Math.min(max, Math.max(min, val)));
}

// Rounds scores to nearest 5 to avoid misleading false numerical precision.
function roundToBand(val, step = 5) {
  return clamp(Math.round(val / step) * step, 0, 100);
}

// Deterministic rule-and-statistics Personal Cooking Twin (v2).
// shortcut: transparent heuristic twin using Cooking DNA + session stats + multimodal evidence; upgrade to personalized ML predictor once >50 labeled sessions per user exist.
export function adaptRecipeForDna(recipe, dna, { targetServings = null } = {}) {
  const baseServings = recipe.servings || 2;
  const servings = targetServings || baseServings;
  const servingRatio = servings / baseServings;
  const fp = dna.flavorProfile || {};

  const spiceMult = scaleByAffinity(fp.spiceTolerance ?? 50, 0.4);
  const saltMult = scaleByAffinity(fp.saltPreference ?? 50, 0.2);
  const oilMult = scaleByAffinity(fp.richness ?? 50, 0.25);
  const sourMult = scaleByAffinity(fp.tanginess ?? 50, 0.25);

  const adaptations = [];
  const adaptedIngredients = (recipe.ingredients || []).map((ing) => {
    const lower = (ing.name || "").toLowerCase();
    let flavorMult = 1.0;
    let reason = null;

    if (/chili|mirch|cayenne|jalapeno|pepper/i.test(lower)) {
      flavorMult = spiceMult;
      if (spiceMult !== 1) reason = `Adjusted ${spiceMult}x for your spice tolerance (${fp.spiceTolerance}/100)`;
    } else if (/salt|namak/i.test(lower)) {
      flavorMult = saltMult;
      if (saltMult !== 1) reason = `Adjusted ${saltMult}x for your salt preference (${fp.saltPreference}/100)`;
    } else if (/\b(oil|ghee|butter|cream|malai|tel)\b/i.test(lower)) {
      flavorMult = oilMult;
      if (oilMult !== 1) reason = `Adjusted ${oilMult}x for your richness profile (${fp.richness}/100)`;
    } else if (/lemon|amchur|tamarind|imli|vinegar|kokum/i.test(lower)) {
      flavorMult = sourMult;
      if (sourMult !== 1) reason = `Adjusted ${sourMult}x for your tanginess preference (${fp.tanginess}/100)`;
    }

    if (reason) adaptations.push({ ingredient: ing.name, multiplier: flavorMult, reason });

    return {
      ...ing,
      originalQuantity: ing.quantity,
      adaptedQuantity: ing.quantity !== null && ing.quantity !== undefined
        ? Number((ing.quantity * servingRatio * flavorMult).toFixed(2))
        : null,
      adaptationReason: reason
    };
  });

  const timingDeltaPct = dna.tendencies?.avgTimingDeltaPct || 0;
  const clampedTimeFactor = Math.min(1.4, Math.max(0.75, 1 + timingDeltaPct / 100));

  const adaptedStages = (recipe.stages || []).map((st) => {
    const predictedSec = Math.round((st.expectedDurationSec || 180) * clampedTimeFactor);
    const twinNudges = [];
    if (timingDeltaPct < -10 && /bhun|onion|masala|roast|simmer/i.test(`${st.name} ${st.instruction}`)) {
      twinNudges.push("Your Cooking DNA shows you tend to cook faster than recipe estimates—don't rush bhunai; wait for tel chhodna.");
    }
    if (st.heatLevel === "high" && dna.tendencies?.preferredHeatStyle === "slow_simmer") {
      twinNudges.push("High-heat step ahead: preheat pan fully before adding aromatics.");
    }
    return {
      ...st,
      predictedDurationSec: predictedSec,
      twinNudges
    };
  });

  return {
    engine: "personal_cooking_twin_rules_v2",
    aiModelUsed: false,
    provenanceClass: "model_prediction",
    recipeId: recipe.recipeId,
    title: recipe.title,
    servings,
    archetype: dna.archetype,
    adaptations,
    ingredients: adaptedIngredients,
    stages: adaptedStages,
    predictedTotalCookSec: adaptedStages.reduce((sum, s) => sum + s.predictedDurationSec, 0)
  };
}

export function predictOutcomeForDna(recipe, dna) {
  const risks = [];
  let confidenceScore = 82;
  const timingDelta = dna.tendencies?.avgTimingDeltaPct || 0;
  const completed = dna.stats?.completedSessions || 0;

  if (completed < 3) {
    confidenceScore -= 15;
    risks.push({
      area: "cold_start_profile",
      severity: "low",
      reason: "Twin has fewer than 3 completed sessions; estimates will sharpen as you log more cooks."
    });
  }

  if (recipe.difficulty === "hard" && completed < 5) {
    confidenceScore -= 10;
    risks.push({
      area: "technique_complexity",
      severity: "medium",
      reason: "Recipe is marked hard; use evidence frames at key sensory transitions."
    });
  }

  if (timingDelta < -12 && (recipe.stages || []).some((s) => /bhun|dum|sim/i.test(s.name))) {
    risks.push({
      area: "rushed_bhunai",
      severity: "medium",
      reason: `Historically you finish ~${Math.abs(timingDelta)}% faster than expected; high risk of raw masala smell if rushed.`
    });
  }

  const hasDairy = (recipe.ingredients || []).some((i) => /dahi|curd|yogurt|cream|malai/i.test(i.name));
  if (hasDairy && dna.tendencies?.preferredHeatStyle === "high_quick") {
    risks.push({
      area: "dairy_curdling",
      severity: "high",
      reason: "Dish uses dairy and your profile favors higher/faster heat—drop flame to sim and whisk dahi before adding."
    });
  }

  return {
    engine: "personal_cooking_twin_rules_v2",
    aiModelUsed: false,
    provenanceClass: "model_prediction",
    recipeId: recipe.recipeId,
    predictedSuccessProbability: Number((Math.max(45, Math.min(95, roundToBand(confidenceScore - risks.length * 4, 5))) / 100).toFixed(2)),
    estimatedCookTimeSec: Math.round(
      (recipe.stages || []).reduce((s, st) => s + (st.expectedDurationSec || 180), 0) *
      Math.min(1.4, Math.max(0.75, 1 + timingDelta / 100))
    ),
    risks,
    twinAdvice: risks.length === 0
      ? "Great match for your Cooking DNA—follow your sensory cues with confidence."
      : `Watch out for ${risks.map((r) => r.area).join(", ")} during this cook.`
  };
}

function extractIngredientProportions(recipe) {
  if (!recipe || !Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) return [];
  const quantified = recipe.ingredients.filter((i) => typeof i.quantity === "number" && i.quantity > 0);
  if (quantified.length === 0) return [];
  const base = quantified.reduce((max, i) => (i.quantity > max.quantity ? i : max), quantified[0]);
  return quantified.map((ing) => ({
    ingredient: ing.name,
    quantity: ing.quantity,
    unit: ing.unit || null,
    ratioToBase: Number((ing.quantity / base.quantity).toFixed(2)),
    baseIngredient: base.name
  }));
}

function extractFamilyMeasurements(recipe) {
  if (!recipe || !Array.isArray(recipe.ingredients)) return [];
  return recipe.ingredients
    .filter((i) => i.familyMeasurement || i.andaazUnit)
    .map((i) => ({
      ingredient: i.name,
      familyMeasurement: i.familyMeasurement || null,
      andaazUnit: i.andaazUnit || null
    }));
}

function aggregateCommonDeviations(sessions = []) {
  const counts = new Map();
  for (const s of sessions) {
    for (const d of s.deviations || []) {
      const key = `${String(d.ingredient || "").toLowerCase().trim()}|${d.direction}`;
      if (!counts.has(key)) {
        counts.set(key, { ingredient: d.ingredient, direction: d.direction, count: 0 });
      }
      counts.get(key).count += 1;
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
}

// Captures all 7 habit dimensions into a reusable Reference Cooking Pattern.
export function buildReferencePatternSignature({
  session,
  stages = [],
  frames = [],
  dna = null,
  recipe = null,
  cookSessions = []
}) {
  const stageSignatures = stages.map((st, idx) => {
    const stageFrames = frames.filter((f) => f.stageId === st.stageId);
    const frameCues = stageFrames.flatMap((f) => f.visualCues || []);
    const keySensoryCues = [...new Set([
      ...(st.confirmedCues || []),
      ...(st.expectedCues || []),
      ...frameCues
    ])];

    const stageClass = recognizeCookingStage({
      stageName: st.name,
      instruction: st.instruction,
      visualCues: keySensoryCues,
      heatLevel: st.heatLevel,
      previousStage: idx > 0 ? undefined : null
    });

    return {
      order: st.order,
      name: st.name,
      canonicalStage: stageClass.predictedStage,
      referenceDurationSec: st.actualDurationSec || st.expectedDurationSec || 180,
      heatLevel: st.heatLevel || "medium",
      keySensoryCues,
      dadiTip: st.dadiTip || null,
      evidenceFrameCount: stageFrames.length
    };
  });

  const heatCounts = {};
  for (const st of stageSignatures) {
    heatCounts[st.heatLevel] = (heatCounts[st.heatLevel] || 0) + 1;
  }
  const dominantHeatLevel = Object.entries(heatCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "medium";
  const techniqueSequence = stageSignatures.map((s) => s.canonicalStage).filter((c) => c && c !== "unknown");

  return {
    totalReferenceDurationSec: stageSignatures.reduce((sum, s) => sum + s.referenceDurationSec, 0),
    stageCount: stageSignatures.length,
    stageSignatures,
    learnedHabits: {
      ingredientProportions: extractIngredientProportions(recipe),
      cookingDurations: {
        totalSec: stageSignatures.reduce((sum, s) => sum + s.referenceDurationSec, 0),
        byStage: stageSignatures.map((s) => ({ order: s.order, name: s.name, sec: s.referenceDurationSec }))
      },
      heatPreferences: {
        dominantHeatLevel,
        preferredHeatStyle: dna?.tendencies?.preferredHeatStyle || "balanced",
        distribution: heatCounts
      },
      sensoryCues: stageSignatures.flatMap((s) => s.keySensoryCues),
      techniquePreferences: {
        archetype: dna?.archetype || "Reference Cook",
        improvisationIndex: dna?.tendencies?.improvisationIndex ?? null,
        canonicalStageSequence: techniqueSequence
      },
      familyMeasurements: extractFamilyMeasurements(recipe),
      commonDeviations: aggregateCommonDeviations(cookSessions.length > 0 ? cookSessions : [session])
    },
    cookHabitSnapshot: {
      archetype: dna?.archetype || "Reference Cook",
      preferredHeatStyle: dna?.tendencies?.preferredHeatStyle || "balanced",
      flavorProfile: dna?.flavorProfile || null,
      gestureCalibrations: dna?.gestureCalibrations || {}
    },
    ...(recipe?.sourceVideo ? { recipeProvenance: recipe.sourceVideo } : {})
  };
}

// Deterministic, explainable cross-cook progress comparison engine with confidence & evidence provenance.
export function compareSessionToReference({
  session,
  stages = [],
  frames = [],
  observations = [],
  rescues = [],
  referencePattern,
  learnerRecipe = null,
  learnerDna = null,
  learnerUser = null
}) {
  const refStages = referencePattern.stageSignatures || [];
  const stageComparisons = [];
  const timingScores = [];
  const cueScores = [];
  const heatScores = [];
  const nextGuidance = [];
  const evidenceReferences = [];
  const matchingTechniques = [];
  const missingEvidence = [];

  const sessionRescues = rescues.filter((r) => r.sessionId === session.sessionId);
  const warningFrames = frames.filter((f) => (f.cueEvaluation?.warnings || []).length > 0);
  const conflictsDetected = detectEvidenceConflicts(observations, stages, frames);

  let stagesWithDirectEvidence = 0;

  for (const refStage of refStages) {
    const learnerStage =
      stages.find((s) => s.order === refStage.order) ||
      stages.find((s) => s.name.toLowerCase() === refStage.name.toLowerCase()) ||
      null;

    if (!learnerStage || learnerStage.status === "pending") {
      stageComparisons.push({
        order: refStage.order,
        name: refStage.name,
        canonicalStage: refStage.canonicalStage || "unknown",
        learnerStatus: learnerStage?.status || "missing",
        referenceDurationSec: refStage.referenceDurationSec,
        learnerDurationSec: null,
        timingAvailable: false,
        pacingVerdict: "not_started",
        referenceHeat: refStage.heatLevel || null,
        learnerHeat: null,
        matchedCues: [],
        missingCues: refStage.keySensoryCues,
        heatMatch: null,
        evidenceIds: [],
        coachingTip: refStage.dadiTip || `Upcoming stage: aim for ~${refStage.referenceDurationSec}s on ${refStage.heatLevel} heat.`
      });
      continue;
    }

    const stageEvidenceIds = [learnerStage.stageId];
    evidenceReferences.push({
      id: learnerStage.stageId,
      type: "stage",
      provenanceClass: "user_entered",
      stageOrder: refStage.order,
      summary: `Stage "${learnerStage.name}" (${learnerStage.status}, heat=${learnerStage.heatLevel})`
    });

    // 1. Timing alignment (computed ONLY when learner duration or start timestamp exists)
    const learnerSec =
      learnerStage.actualDurationSec ||
      (learnerStage.startedAt
        ? Math.max(1, Math.round((Date.now() - Date.parse(learnerStage.startedAt)) / 1000))
        : null);

    let timingScore = 100;
    let deltaSec = null;
    let deltaPct = null;
    let pacingVerdict = learnerSec === null ? "no_timing" : "on_pace";

    if (learnerSec !== null && refStage.referenceDurationSec > 0) {
      deltaSec = learnerSec - refStage.referenceDurationSec;
      deltaPct = Math.round((deltaSec / refStage.referenceDurationSec) * 100);
      const absPct = Math.abs(deltaPct);

      if (learnerStage.status === "in_progress" && deltaPct < -15) {
        pacingVerdict = "in_progress";
        timingScore = 90;
      } else if (absPct <= 15) {
        pacingVerdict = "on_pace";
        timingScore = 100;
      } else {
        pacingVerdict = deltaPct < 0 ? "too_fast" : "too_slow";
        timingScore = clamp(100 - (absPct - 15) * 1.4, 20, 95);
      }
      timingScores.push(timingScore);
    } else {
      missingEvidence.push(`Stage ${refStage.order} ("${refStage.name}") has no recorded duration or timestamp.`);
    }

    // 2. Sensory cue alignment (confirmed stage cues + evidence frames + multimodal observations on this stage)
    const stageFrames = frames.filter((f) => f.stageId === learnerStage.stageId);
    const stageObs = observations.filter((o) => o.stageId === learnerStage.stageId);
    if (stageFrames.length > 0 || stageObs.length > 0) {
      stagesWithDirectEvidence += 1;
    }

    for (const f of stageFrames) {
      stageEvidenceIds.push(f.frameId);
      evidenceReferences.push({
        id: f.frameId,
        type: "evidence_frame",
        provenanceClass: f.mediaId ? "observed_fact" : "user_entered",
        stageOrder: refStage.order,
        summary: f.caption || `Frame cues: ${(f.visualCues || []).join(", ")}`
      });
    }
    for (const o of stageObs) {
      stageEvidenceIds.push(o.observationId);
      evidenceReferences.push({
        id: o.observationId,
        type: `observation:${o.modality}`,
        provenanceClass: o.provenanceClass,
        stageOrder: refStage.order,
        summary: o.payload?.text || `${o.modality} recorded`
      });
    }

    const obsCues = stageObs.flatMap((o) => (Array.isArray(o.payload?.visualCues) ? o.payload.visualCues : []));
    const learnerCues = new Set(
      [
        ...(learnerStage.confirmedCues || []),
        ...stageFrames.flatMap((f) => f.visualCues || []),
        ...obsCues
      ].map((c) => String(c).toLowerCase().trim())
    );

    const refCues = refStage.keySensoryCues || [];
    const matchedCues = refCues.filter((rc) => learnerCues.has(rc.toLowerCase().trim()));
    const missingCues = refCues.filter((rc) => !learnerCues.has(rc.toLowerCase().trim()));
    const cueScore = refCues.length > 0
      ? clamp((matchedCues.length / refCues.length) * 100)
      : 100;
    cueScores.push(cueScore);

    // 3. Heat level alignment
    const refHeatRank = HEAT_RANK[refStage.heatLevel] ?? 3;
    const learnerHeatRank = HEAT_RANK[learnerStage.heatLevel] ?? 3;
    const heatDiff = learnerHeatRank - refHeatRank;
    const heatScore = clamp(100 - Math.abs(heatDiff) * 25, 30, 100);
    heatScores.push(heatScore);

    // Record concrete matching techniques backed by evidence
    if (heatDiff === 0) {
      matchingTechniques.push({
        stageOrder: refStage.order,
        stageName: refStage.name,
        dimension: "heat_control",
        summary: `Matched ${referencePattern.cookLabel}'s ${refStage.heatLevel} heat on "${refStage.name}"`,
        evidenceIds: [...stageEvidenceIds]
      });
    }
    if (pacingVerdict === "on_pace") {
      matchingTechniques.push({
        stageOrder: refStage.order,
        stageName: refStage.name,
        dimension: "timing_pace",
        summary: `Pacing on "${refStage.name}" (${learnerSec}s) matched reference (~${refStage.referenceDurationSec}s within ±15%)`,
        evidenceIds: [...stageEvidenceIds]
      });
    }
    if (matchedCues.length > 0) {
      matchingTechniques.push({
        stageOrder: refStage.order,
        stageName: refStage.name,
        dimension: "sensory_cues",
        summary: `Verified sensory cue(s) on "${refStage.name}": ${matchedCues.join(", ")}`,
        evidenceIds: [...stageEvidenceIds]
      });
    }

    let coachingTip = "Closely matching reference pattern.";
    let evidenceExplanation = `Stage "${learnerStage.name}" aligns with ${referencePattern.cookLabel}'s timing, heat, and sensory cues.`;
    if (missingCues.length > 0) {
      coachingTip = `Check for missing sensory cues (${missingCues.join(", ")}) before advancing.`;
      evidenceExplanation = `Reference "${refStage.name}" expects [${refCues.join(", ")}], while current session recorded [${[...learnerCues].join(", ") || "none"}].`;
    } else if (pacingVerdict === "too_fast") {
      coachingTip = `Stage finished ~${Math.abs(deltaPct)}% faster than ${referencePattern.cookLabel}'s reference—slow down slightly so flavors develop fully.`;
      evidenceExplanation = `Recorded duration ${learnerSec}s vs. reference ${refStage.referenceDurationSec}s (${deltaSec}s faster).`;
    } else if (pacingVerdict === "too_slow") {
      coachingTip = `Stage took ~${deltaPct}% longer than reference—watch moisture levels to avoid sticking or over-reduction.`;
      evidenceExplanation = `Recorded duration ${learnerSec}s vs. reference ${refStage.referenceDurationSec}s (+${deltaSec}s slower).`;
    } else if (heatDiff > 0) {
      coachingTip = `Your heat (${learnerStage.heatLevel}) is higher than reference (${refStage.heatLevel})—drop flame to prevent scorching.`;
      evidenceExplanation = `Logged heat "${learnerStage.heatLevel}" is ${heatDiff} level(s) hotter than reference "${refStage.heatLevel}".`;
    } else if (heatDiff < 0) {
      coachingTip = `Your heat (${learnerStage.heatLevel}) is lower than reference (${refStage.heatLevel})—expect slightly longer cook time.`;
      evidenceExplanation = `Logged heat "${learnerStage.heatLevel}" is ${Math.abs(heatDiff)} level(s) gentler than reference "${refStage.heatLevel}".`;
    }

    if (learnerStage.status === "in_progress" || missingCues.length > 0 || pacingVerdict === "too_fast" || heatDiff > 0 || pacingVerdict === "too_slow") {
      nextGuidance.push({
        stageOrder: refStage.order,
        stageName: refStage.name,
        priority: learnerStage.status === "in_progress" ? "immediate" : "review",
        guidance: coachingTip,
        evidenceExplanation,
        evidenceIds: [...stageEvidenceIds]
      });
    }

    stageComparisons.push({
      order: refStage.order,
      name: refStage.name,
      canonicalStage: refStage.canonicalStage || "unknown",
      learnerStatus: learnerStage.status,
      referenceDurationSec: refStage.referenceDurationSec,
      learnerDurationSec: learnerSec,
      timingAvailable: learnerSec !== null,
      deltaSec,
      deltaPct,
      pacingVerdict,
      referenceHeat: refStage.heatLevel,
      learnerHeat: learnerStage.heatLevel,
      heatMatch: heatDiff === 0,
      matchedCues,
      missingCues,
      stageCueAlignmentPct: roundToBand(cueScore, 5),
      evidenceIds: stageEvidenceIds,
      coachingTip,
      evidenceExplanation
    });
  }

  // Sequence comparison (canonical cooking stage order: reference vs. current cook)
  const referenceSequence = refStages
    .map((s) => ({ order: s.order, name: s.name, canonicalStage: s.canonicalStage || "unknown" }))
    .filter((s) => s.canonicalStage !== "unknown");

  const startedLearnerStages = [...stages]
    .filter((s) => s.status !== "pending")
    .sort((a, b) => {
      if (a.startedAt && b.startedAt) return Date.parse(a.startedAt) - Date.parse(b.startedAt);
      return (a.order || 0) - (b.order || 0);
    })
    .map((s) => ({
      order: s.order,
      name: s.name,
      stageId: s.stageId,
      canonicalStage: recognizeCookingStage({
        stageName: s.name,
        instruction: s.instruction,
        visualCues: s.confirmedCues || [],
        heatLevel: s.heatLevel
      }).predictedStage
    }));

  const currentCanonicalSeq = startedLearnerStages
    .map((s) => s.canonicalStage)
    .filter((c) => c && c !== "unknown");
  const refCanonicalSeq = referenceSequence.map((s) => s.canonicalStage);

  const skippedStages = refStages
    .filter((rs) => !stages.some((ls) => (ls.order === rs.order || ls.name.toLowerCase() === rs.name.toLowerCase()) && ls.status !== "pending"))
    .map((rs) => ({ order: rs.order, name: rs.name, canonicalStage: rs.canonicalStage || "unknown" }));

  const extraStages = startedLearnerStages
    .filter((ls) => !refStages.some((rs) => rs.order === ls.order || rs.name.toLowerCase() === ls.name.toLowerCase()))
    .map((ls) => ({ order: ls.order, name: ls.name, canonicalStage: ls.canonicalStage }));

  const outOfOrderStages = [];
  let prevRefIdx = -1;
  for (const ls of startedLearnerStages) {
    const idx = refStages.findIndex((rs) => rs.order === ls.order || rs.name.toLowerCase() === ls.name.toLowerCase());
    if (idx >= 0) {
      if (idx < prevRefIdx) {
        outOfOrderStages.push({
          name: ls.name,
          expectedOrder: refStages[idx].order,
          observedOrder: ls.order,
          note: `Stage "${ls.name}" occurred later in timestamp order than expected in ${referencePattern.cookLabel}'s sequence.`
        });
      }
      prevRefIdx = Math.max(prevRefIdx, idx);
    }
  }

  const sequenceComparison = {
    referenceSequence: refCanonicalSeq,
    currentSequence: currentCanonicalSeq,
    sequenceAligned: skippedStages.length === 0 && outOfOrderStages.length === 0 && extraStages.length === 0 && refCanonicalSeq.length > 0,
    skippedStages,
    outOfOrderStages,
    extraStages
  };

  // Evidence-backed Ingredient & Proportion comparison (ONLY when supported by actual recipe quantities or logged deviations)
  const refProps = referencePattern.learnedHabits?.ingredientProportions || [];
  const learnerProps = extractIngredientProportions(learnerRecipe);
  const proportionDifferences = [];
  const loggedDeviations = Array.isArray(session.deviations) ? session.deviations : [];

  if (refProps.length > 0 && learnerProps.length > 0) {
    const learnerByName = new Map(learnerProps.map((p) => [p.ingredient.toLowerCase().trim(), p]));
    for (const rp of refProps) {
      const lp = learnerByName.get(rp.ingredient.toLowerCase().trim());
      if (!lp) continue;
      const ratioDiff = Number((lp.ratioToBase - rp.ratioToBase).toFixed(2));
      if (Math.abs(ratioDiff) >= 0.08) {
        proportionDifferences.push({
          ingredient: rp.ingredient,
          source: "recipe_quantities",
          referenceRatio: rp.ratioToBase,
          currentRatio: lp.ratioToBase,
          referenceQty: `${rp.quantity}${rp.unit ? ` ${rp.unit}` : ""}`,
          currentQty: `${lp.quantity}${lp.unit ? ` ${lp.unit}` : ""}`,
          explanation: `Relative proportion to base ingredient is ${ratioDiff > 0 ? "higher" : "lower"} (${lp.ratioToBase} vs. reference ${rp.ratioToBase}).`
        });
      }
    }
  }
  for (const dev of loggedDeviations) {
    if (!dev?.ingredient) continue;
    proportionDifferences.push({
      ingredient: dev.ingredient,
      source: "session_deviation",
      direction: dev.direction || "adjusted",
      explanation: `Current cook logged using "${dev.direction || "adjusted"}" ${dev.ingredient}${dev.note ? ` (${dev.note})` : ""}.`
    });
    evidenceReferences.push({
      id: `dev_${String(dev.ingredient).toLowerCase().replace(/\s+/g, "_")}`,
      type: "ingredient_deviation",
      provenanceClass: "user_entered",
      stageOrder: null,
      summary: `Logged deviation: ${dev.direction} ${dev.ingredient}`
    });
  }

  const proportionEvidenceAvailable = (refProps.length > 0 && learnerProps.length > 0) || loggedDeviations.length > 0;
  if (!proportionEvidenceAvailable) {
    missingEvidence.push("Ingredient proportions could not be compared because quantified ingredient amounts or session deviations are not recorded on both sides.");
  }

  const proportionComparison = {
    evidenceAvailable: proportionEvidenceAvailable,
    referenceQuantifiedCount: refProps.length,
    currentQuantifiedCount: learnerProps.length,
    loggedDeviationsCount: loggedDeviations.length,
    differences: proportionDifferences,
    note: proportionEvidenceAvailable
      ? (proportionDifferences.length > 0
          ? `${proportionDifferences.length} evidence-backed ingredient/proportion difference(s) found.`
          : "Quantified recipe proportions match closely with no logged ingredient deviations.")
      : "No quantified proportions or deviations available on both sides — no ingredient differences invented."
  };

  for (const r of sessionRescues) {
    evidenceReferences.push({
      id: r.rescueId || "rescue",
      type: "rescue_event",
      provenanceClass: "user_entered",
      stageOrder: null,
      summary: `Rescue triggered: ${r.problemKey}`
    });
  }

  const avg = (arr, fallback = 75) =>
    arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : fallback;

  const stagesCompared = stageComparisons.filter((s) => s.pacingVerdict !== "not_started").length;
  const timingEvidenceAvailable = timingScores.length > 0;
  const timingAlignmentScore = roundToBand(avg(timingScores, 75), 5);
  const sensoryCueAlignmentScore = roundToBand(avg(cueScores, 75), 5);
  const penalty = Math.min(40, warningFrames.length * 10 + sessionRescues.length * 12);
  const heatAndTechniqueScore = roundToBand(clamp(avg(heatScores, 85) - penalty), 5);

  const rawWeightedScore = Number(
    (timingAlignmentScore * 0.4 + sensoryCueAlignmentScore * 0.4 + heatAndTechniqueScore * 0.2).toFixed(1)
  );
  const overallAlignmentScore = roundToBand(rawWeightedScore, 5);

  // Honest confidence scoring based on coverage, direct observations, timing data, and absence of conflicts
  const confidenceReasons = [];
  let conf = 0.85;
  const coverageRatio = refStages.length > 0 ? stagesCompared / refStages.length : 0;
  if (stagesCompared === 0) {
    conf = 0.2;
    confidenceReasons.push("No stages have started yet; alignment score is a baseline placeholder.");
    missingEvidence.push("No cooking stages have been started or completed in the current session.");
  } else if (coverageRatio < 0.5) {
    conf -= 0.25;
    confidenceReasons.push(`Only ${stagesCompared} of ${refStages.length} reference stages observed so far.`);
  }
  if (stagesCompared > 0 && !timingEvidenceAvailable) {
    conf -= 0.1;
    confidenceReasons.push("No stage timestamps or durations were recorded; timing score uses neutral 75 baseline.");
  }
  if (stagesCompared > 0 && stagesWithDirectEvidence === 0) {
    conf -= 0.18;
    confidenceReasons.push("No photo frames or multimodal observations attached; relying solely on self-reported stage logs.");
    missingEvidence.push("No visual frames or multimodal observations attached to the current session.");
  }
  if (conflictsDetected.length > 0) {
    conf -= Math.min(0.3, conflictsDetected.length * 0.15);
    confidenceReasons.push(`${conflictsDetected.length} conflicting observation(s) detected across session evidence.`);
  }
  const confidence = Number(Math.max(0.2, Math.min(0.95, conf)).toFixed(2));
  const confidenceBand = confidence >= 0.75 ? "high" : confidence >= 0.5 ? "medium" : "low";
  const alignmentMargin = confidence >= 0.75 ? 5 : confidence >= 0.5 ? 10 : 20;

  const alignmentBand =
    overallAlignmentScore >= 85 ? "master_match" :
    overallAlignmentScore >= 65 ? "close_track" :
    overallAlignmentScore >= 45 ? "needs_adjustment" :
    "diverging";

  if (skippedStages.length > 0 && stagesCompared > 0) {
    nextGuidance.push({
      stageOrder: skippedStages[0].order,
      stageName: skippedStages[0].name,
      priority: "review",
      guidance: `Complete or verify skipped reference stage "${skippedStages[0].name}" (${skippedStages[0].canonicalStage}).`,
      evidenceExplanation: `${skippedStages.length} of ${refStages.length} reference stage(s) not started in current session.`,
      evidenceIds: []
    });
  }

  const actionableNextSteps = nextGuidance.length > 0
    ? nextGuidance.slice(0, 5).map((g) => g.guidance)
    : ["Stay on pace and capture an evidence frame at the next sensory transition."];

  if (conflictsDetected.length > 0) {
    actionableNextSteps.unshift(`Verify conflicting signals: ${conflictsDetected[0].description}`);
  }

  const totalLoggedDurationSec = stages.reduce((sum, s) => sum + (Number(s.actualDurationSec) || 0), 0);

  return {
    engine: "personal_cooking_twin_compare_v2",
    aiModelUsed: false,
    deterministicEngine: true,
    provenanceClass: "deterministic_rule",
    sessionId: session.sessionId,
    referencePatternId: referencePattern.patternId,
    referenceCookLabel: referencePattern.cookLabel,
    referenceCookProfile: {
      cookLabel: referencePattern.cookLabel,
      title: referencePattern.title || referencePattern.cookLabel,
      archetype: referencePattern.cookHabitSnapshot?.archetype || "Reference Cook",
      dominantHeatLevel: referencePattern.learnedHabits?.heatPreferences?.dominantHeatLevel || "medium",
      preferredHeatStyle: referencePattern.cookHabitSnapshot?.preferredHeatStyle || "balanced",
      totalReferenceDurationSec: referencePattern.totalReferenceDurationSec || 0,
      stageCount: refStages.length,
      familyMeasurements: referencePattern.learnedHabits?.familyMeasurements || [],
      ingredientProportions: refProps,
      recipeProvenance: referencePattern.recipeProvenance || null
    },
    currentCookProfile: {
      cookLabel: learnerUser?.name || session.cookName || "Current Cook",
      sessionId: session.sessionId,
      sessionTitle: session.title || "Cooking Session",
      status: session.status || "active",
      archetype: learnerDna?.archetype || "Emerging Andaaz Cook",
      preferredHeatStyle: learnerDna?.tendencies?.preferredHeatStyle || "balanced",
      totalLoggedDurationSec: totalLoggedDurationSec > 0 ? totalLoggedDurationSec : null,
      completedStagesCount: stages.filter((s) => s.status === "completed").length,
      totalStagesCount: stages.length
    },
    overallAlignmentScore,
    alignmentRange: {
      min: Math.max(0, overallAlignmentScore - alignmentMargin),
      max: Math.min(100, overallAlignmentScore + alignmentMargin),
      marginPts: alignmentMargin
    },
    alignmentBand,
    confidence,
    confidenceBand,
    lowConfidence: confidence < 0.55,
    confidenceReasons,
    missingEvidence,
    scoreBreakdown: {
      timingAlignmentScore,
      timingEvidenceAvailable,
      sensoryCueAlignmentScore,
      heatAndTechniqueScore,
      penaltyPoints: penalty,
      rawWeightedScore,
      weights: { timing: 0.4, sensoryCues: 0.4, heatAndTechnique: 0.2 },
      formula: `(${timingAlignmentScore} × 0.40) + (${sensoryCueAlignmentScore} × 0.40) + (${heatAndTechniqueScore} × 0.20) = ${rawWeightedScore} → rounded to ${overallAlignmentScore} (±${alignmentMargin} pts)`
    },
    matchingTechniques,
    sequenceComparison,
    proportionComparison,
    telemetry: {
      stagesCompared,
      totalReferenceStages: refStages.length,
      stagesWithDirectEvidence,
      timingEvidenceAvailable,
      warningFramesDetected: warningFrames.length,
      rescuesTriggered: sessionRescues.length,
      conflictsCount: conflictsDetected.length
    },
    conflictsDetected,
    evidenceReferences,
    stageComparisons,
    actionableNextSteps,
    nextGuidance: nextGuidance.slice(0, 5)
  };
}

export function createCookingTwinModule({ store, config, cookingDnaModule, sessionsModule }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  async function loadAccessibleRecipe(recipeId, userId) {
    const recipe = await store.getItem(`RECIPE#${recipeId}`, "META");
    if (!recipe) throw new NotFoundError("Recipe not found");
    if (recipe.visibility !== "public" && recipe.userId !== userId) {
      throw new ForbiddenError("You do not have access to this private recipe");
    }
    return recipe;
  }

  return {
    async summary(user) {
      const [dna, patterns] = await Promise.all([
        cookingDnaModule.get(user.userId),
        store.queryByPk(`USER#${user.userId}`, { skPrefix: "TWIN_PATTERN#", limit: 50 })
      ]);
      return {
        engine: "personal_cooking_twin_rules_v2",
        aiModelUsed: false,
        userId: user.userId,
        archetype: dna.archetype,
        readiness: dna.stats.completedSessions >= 3 ? "calibrated" : "learning",
        completedSessions: dna.stats.completedSessions,
        publishedReferencePatterns: patterns.length,
        flavorProfile: dna.flavorProfile,
        tendencies: dna.tendencies,
        calibratedGestures: Object.keys(dna.gestureCalibrations || {})
      };
    },

    async adapt(user, body) {
      const data = assertValid({
        recipeId: validateString(body.recipeId, "recipeId", { required: true, max: 64 }),
        servings: validateNumber(body.servings, "servings", { integer: true, min: 1, max: 50 })
      });
      const [recipe, dna] = await Promise.all([
        loadAccessibleRecipe(data.recipeId, user.userId),
        cookingDnaModule.get(user.userId)
      ]);
      return adaptRecipeForDna(recipe, dna, { targetServings: data.servings });
    },

    async predict(user, body) {
      const data = assertValid({
        recipeId: validateString(body.recipeId, "recipeId", { required: true, max: 64 })
      });
      const [recipe, dna] = await Promise.all([
        loadAccessibleRecipe(data.recipeId, user.userId),
        cookingDnaModule.get(user.userId)
      ]);
      return predictOutcomeForDna(recipe, dna);
    },

    async createReferencePattern(user, body) {
      const data = assertValid({
        sessionId: validateString(body.sessionId, "sessionId", { required: true, max: 64 }),
        title: validateString(body.title, "title", { min: 2, max: 160 }),
        cookLabel: validateString(body.cookLabel, "cookLabel", { min: 2, max: 100 }),
        visibility: validateString(body.visibility ?? "public", "visibility", { enumValues: ["public", "private"] }),
        notes: validateString(body.notes, "notes", { max: 1000 })
      });

      const session = await sessionsModule.getOwnedSession(data.sessionId, user.userId);
      if (session.status !== "completed") {
        throw new ConflictError("Only completed cooking sessions can be saved as a reference pattern");
      }

      const [stages, frames, dna, cookSessions, recipe] = await Promise.all([
        store.queryByPk(`SESSION#${session.sessionId}`, { skPrefix: "STAGE#", limit: 100 }),
        store.queryByPk(`SESSION#${session.sessionId}`, { skPrefix: "FRAME#", limit: 200 }),
        cookingDnaModule.get(user.userId),
        store.queryByPk(`USER#${user.userId}`, { skPrefix: "SESSION#", limit: 100 }),
        session.recipeId ? store.getItem(`RECIPE#${session.recipeId}`, "META") : Promise.resolve(null)
      ]);

      const signature = buildReferencePatternSignature({
        session,
        stages,
        frames,
        dna,
        recipe,
        cookSessions
      });
      const now = new Date().toISOString();
      const patternId = `pat_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

      const record = {
        [pkAttr]: `TWIN_PATTERN#${patternId}`,
        [skAttr]: "META",
        entityType: "TWIN_REFERENCE_PATTERN",
        patternId,
        userId: user.userId,
        cookLabel: data.cookLabel || user.name,
        title: data.title || `${user.name}'s ${session.title}`,
        recipeId: session.recipeId,
        sourceSessionId: session.sessionId,
        cuisine: session.cuisine,
        dishType: session.dishType,
        visibility: data.visibility,
        notes: data.notes || "",
        ...signature,
        createdAt: now,
        updatedAt: now
      };

      await store.putItem(record);
      await store.putItem({
        [pkAttr]: `USER#${user.userId}`,
        [skAttr]: `TWIN_PATTERN#${now}#${patternId}`,
        entityType: "USER_TWIN_PATTERN_INDEX",
        patternId,
        userId: user.userId,
        cookLabel: record.cookLabel,
        title: record.title,
        recipeId: record.recipeId,
        dishType: record.dishType,
        visibility: record.visibility,
        totalReferenceDurationSec: record.totalReferenceDurationSec,
        stageCount: record.stageCount,
        createdAt: now
      });

      return stripDbKeys(record, pkAttr, skAttr);
    },

    async listReferencePatterns(user, query = {}) {
      const { limit, offset } = parsePagination(query);
      const scope = query.scope || "all";
      let items;

      if (scope === "mine") {
        items = await store.queryByPk(`USER#${user.userId}`, {
          skPrefix: "TWIN_PATTERN#",
          limit: 200,
          scanForward: false
        });
      } else {
        const all = await store.scanByEntityType("TWIN_REFERENCE_PATTERN", { limit: 300 });
        items = all.filter((p) => p.visibility === "public" || p.userId === user.userId);
      }

      const recipeId = query.recipeId ? String(query.recipeId) : null;
      const dishType = query.dishType ? String(query.dishType).toLowerCase() : null;

      const filtered = items
        .map((p) => stripDbKeys(p, pkAttr, skAttr))
        .filter((p) => (!recipeId || p.recipeId === recipeId) && (!dishType || (p.dishType || "").toLowerCase() === dishType))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        limit,
        offset
      };
    },

    async getReferencePattern(patternId, user) {
      const pattern = await store.getItem(`TWIN_PATTERN#${patternId}`, "META");
      if (!pattern) throw new NotFoundError("Reference pattern not found");
      if (pattern.visibility !== "public" && pattern.userId !== user.userId) {
        throw new ForbiddenError("This reference pattern is private");
      }
      return stripDbKeys(pattern, pkAttr, skAttr);
    },

    async deleteReferencePattern(patternId, user) {
      const pattern = await store.getItem(`TWIN_PATTERN#${patternId}`, "META");
      if (!pattern) throw new NotFoundError("Reference pattern not found");
      if (pattern.userId !== user.userId) {
        throw new ForbiddenError("Only the owner can delete this reference pattern");
      }
      await store.deleteItem(`TWIN_PATTERN#${patternId}`, "META");
      await store.deleteItem(`USER#${user.userId}`, `TWIN_PATTERN#${pattern.createdAt}#${patternId}`);
      return { deleted: true, patternId };
    },

    async compareSession(user, body) {
      const data = assertValid({
        sessionId: validateString(body.sessionId, "sessionId", { required: true, max: 64 }),
        referencePatternId: validateString(body.referencePatternId, "referencePatternId", { required: true, max: 64 })
      });

      const session = await sessionsModule.getOwnedSession(data.sessionId, user.userId);
      const referencePattern = await this.getReferencePattern(data.referencePatternId, user);

      const [stages, frames, observations, rescues, learnerDna, learnerRecipe] = await Promise.all([
        store.queryByPk(`SESSION#${session.sessionId}`, { skPrefix: "STAGE#", limit: 100 }),
        store.queryByPk(`SESSION#${session.sessionId}`, { skPrefix: "FRAME#", limit: 200 }),
        store.queryByPk(`SESSION#${session.sessionId}`, { skPrefix: "OBS#", limit: 300 }),
        store.queryByPk(`USER#${user.userId}`, { skPrefix: "RESCUE#", limit: 200 }),
        cookingDnaModule.get(user.userId),
        session.recipeId ? store.getItem(`RECIPE#${session.recipeId}`, "META") : Promise.resolve(null)
      ]);

      return compareSessionToReference({
        session,
        stages,
        frames,
        observations,
        rescues,
        referencePattern,
        learnerRecipe,
        learnerDna,
        learnerUser: user
      });
    }
  };
}
