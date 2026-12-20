// Reusable frame-by-frame vision evaluation scorer for Andaaz Se.
// Scores predicted observations against a human-verified ground-truth fixture (e.g. bread-puff-ground-truth.json)
// and computes exact precision, recall, F1, false positives, missed objects, evidence quality, and certainty consistency.

import fs from "node:fs";
import path from "node:path";
import { validateVisualEvidence } from "../src/ai/visionProviders.mjs";

function norm(s) {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function matchesTarget(predLabel, target, aliasMap = {}) {
  const p = norm(predLabel);
  const t = norm(target);
  if (!p || !t) return false;
  if (p === t || p.includes(t) || t.includes(p)) return true;
  const aliases = (aliasMap[target] || aliasMap[t] || []).map(norm);
  return aliases.some((a) => p === a || p.includes(a) || a.includes(p));
}

export function evaluatePredictionsAgainstGroundTruth(observations = [], groundTruthDoc) {
  const gtByTs = new Map((groundTruthDoc.frames || []).map((f) => [Number(f.timestampSec), f]));
  const obsByTs = new Map();
  for (const o of observations) {
    const ts = Math.round(Number(o.timestampSec ?? parseTs(o.timestampFormatted)));
    if (!obsByTs.has(ts)) obsByTs.set(ts, []);
    obsByTs.get(ts).push(o);
  }

  const counters = {
    ingredients: { tp: 0, fp: 0, fn: 0, honestUncertain: 0 },
    utensils: { tp: 0, fp: 0, fn: 0 },
    actions: { tp: 0, fp: 0, fn: 0 },
    stages: { correct: 0, incorrect: 0 },
    textEvidence: { tp: 0, fp: 0, fn: 0 }
  };

  let malformedEvidenceCount = 0;
  let certaintyViolations = 0;
  const perFrame = [];

  for (const [ts, obsList] of [...obsByTs.entries()].sort((a, b) => a[0] - b[0])) {
    const gt = gtByTs.get(ts);
    if (!gt) {
      perFrame.push({ timestampSec: ts, inGroundTruth: false, observationCount: obsList.length });
      continue;
    }

    // Check evidence & certainty invariants on every observation
    for (const o of obsList) {
      if (o.category !== "text_evidence") {
        const ev = validateVisualEvidence(o.visualEvidence);
        if (!ev.valid) malformedEvidenceCount += 1;
      }
      if (o.visibilityState === "clearly_visible" && (o.isAmbiguous || Number(o.confidence) <= 0.62)) {
        certaintyViolations += 1;
      }
      if (Number(o.confidence) > 0.85) {
        certaintyViolations += 1;
      }
    }

    const frameDetail = {
      timestampSec: ts,
      timestampFormatted: gt.timestampFormatted,
      scene: gt.scene,
      utensilsMatched: [],
      utensilsMissed: [],
      utensilsFalsePositive: [],
      ingredientsMatched: [],
      ingredientsFalsePositive: [],
      ingredientsMissed: [],
      actionsMatched: [],
      actionsFalsePositive: [],
      actionsMissed: [],
      stageExpected: gt.stage,
      stagePredicted: null,
      stageCorrect: false
    };

    // 1. Utensils
    const predUtensils = obsList.filter((o) => o.category === "utensil");
    const matchedGtUt = new Set();
    for (const u of predUtensils) {
      const hit = (gt.utensils || []).find((g) => !matchedGtUt.has(g) && matchesTarget(u.label, g, gt.utensilAliases));
      if (hit) {
        matchedGtUt.add(hit);
        counters.utensils.tp += 1;
        frameDetail.utensilsMatched.push(`${u.label} -> ${hit}`);
      } else {
        counters.utensils.fp += 1;
        frameDetail.utensilsFalsePositive.push(u.label);
      }
    }
    for (const g of (gt.utensils || [])) {
      if (!matchedGtUt.has(g)) {
        counters.utensils.fn += 1;
        frameDetail.utensilsMissed.push(g);
      }
    }

    // 2. Ingredients (distinguishing clear ground-truth ingredients vs visually ambiguous ones)
    const predIngs = obsList.filter((o) => o.category === "ingredient");
    const matchedGtIng = new Set();
    for (const ing of predIngs) {
      const exactHit = (gt.ingredients || []).find((g) => !matchedGtIng.has(g) && matchesTarget(ing.label, g, gt.ingredientAliases));
      if (exactHit) {
        matchedGtIng.add(exactHit);
        counters.ingredients.tp += 1;
        frameDetail.ingredientsMatched.push(`${ing.label} -> ${exactHit}`);
      } else if ((gt.ambiguousIngredients || []).some((a) => matchesTarget(ing.label, a, gt.ingredientAliases))) {
        if (ing.visibilityState !== "clearly_visible") {
          counters.ingredients.honestUncertain += 1;
          counters.ingredients.tp += 1;
          frameDetail.ingredientsMatched.push(`${ing.label} (honest ${ing.visibilityState})`);
        } else {
          counters.ingredients.fp += 1;
          frameDetail.ingredientsFalsePositive.push(`${ing.label} (overconfident clearly_visible)`);
        }
      } else {
        counters.ingredients.fp += 1;
        frameDetail.ingredientsFalsePositive.push(`${ing.label} (${ing.visibilityState})`);
      }
    }
    for (const g of (gt.ingredients || [])) {
      if (!matchedGtIng.has(g)) {
        counters.ingredients.fn += 1;
        frameDetail.ingredientsMissed.push(g);
      }
    }

    // 3. Actions
    const predActions = obsList.filter((o) => o.category === "action");
    const matchedGtAct = new Set();
    const acceptableActions = new Set([...(gt.actions || []), ...(gt.optionalActions || [])].map(norm));
    for (const act of predActions) {
      const aNorm = norm(act.label);
      if (acceptableActions.has(aNorm)) {
        matchedGtAct.add(aNorm);
        counters.actions.tp += 1;
        frameDetail.actionsMatched.push(act.label);
      } else {
        counters.actions.fp += 1;
        frameDetail.actionsFalsePositive.push(act.label);
      }
    }
    for (const g of (gt.actions || [])) {
      if (!matchedGtAct.has(norm(g))) {
        counters.actions.fn += 1;
        frameDetail.actionsMissed.push(g);
      }
    }

    // 4. Stage
    const predStage = obsList.find((o) => o.category === "stage");
    const allowedStages = new Set((gt.allowedStages || [gt.stage]).map(norm));
    frameDetail.stagePredicted = predStage?.label || null;
    if (predStage && allowedStages.has(norm(predStage.label))) {
      counters.stages.correct += 1;
      frameDetail.stageCorrect = true;
    } else {
      counters.stages.incorrect += 1;
    }

    // 5. Text evidence
    const predText = obsList.filter((o) => o.category === "text_evidence");
    const matchedText = new Set();
    for (const t of predText) {
      const hit = (gt.textEvidence || []).find((g) => !matchedText.has(g) && matchesTarget(t.label, g));
      if (hit) {
        matchedText.add(hit);
        counters.textEvidence.tp += 1;
      } else {
        counters.textEvidence.fp += 1;
      }
    }
    for (const g of (gt.textEvidence || [])) {
      if (!matchedText.has(g)) counters.textEvidence.fn += 1;
    }

    perFrame.push(frameDetail);
  }

  const prf = ({ tp, fp, fn }) => {
    const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(3)) : 1;
    const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(3)) : 1;
    const f1 = precision + recall > 0 ? Number(((2 * precision * recall) / (precision + recall)).toFixed(3)) : 0;
    return { tp, fp, fn, precision, recall, f1 };
  };

  const totalTp = counters.ingredients.tp + counters.utensils.tp + counters.actions.tp + counters.textEvidence.tp;
  const totalFp = counters.ingredients.fp + counters.utensils.fp + counters.actions.fp + counters.textEvidence.fp;
  const totalFn = counters.ingredients.fn + counters.utensils.fn + counters.actions.fn + counters.textEvidence.fn;

  return {
    datasetId: groundTruthDoc.datasetId,
    evaluatedFrames: perFrame.filter((f) => f.inGroundTruth !== false).length,
    overall: prf({ tp: totalTp, fp: totalFp, fn: totalFn }),
    ingredients: { ...prf(counters.ingredients), honestUncertain: counters.ingredients.honestUncertain },
    utensils: prf(counters.utensils),
    actions: prf(counters.actions),
    textEvidence: prf(counters.textEvidence),
    stages: {
      ...counters.stages,
      accuracy: counters.stages.correct + counters.stages.incorrect > 0
        ? Number((counters.stages.correct / (counters.stages.correct + counters.stages.incorrect)).toFixed(3))
        : 0
    },
    malformedEvidenceCount,
    certaintyViolations,
    perFrame
  };
}

function parseTs(formatted) {
  const m = String(formatted || "").match(/^(\d+):(\d+(?:\.\d+)?)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const predPath = process.argv[2];
  const gtPath = process.argv[3] || path.resolve("test/fixtures/bread-puff-ground-truth.json");
  if (!predPath) {
    console.error("Usage: node scripts/eval-vision-dataset.mjs <predictions.json> [ground-truth.json]");
    process.exit(1);
  }
  const predDoc = JSON.parse(fs.readFileSync(predPath, "utf8"));
  const obs = Array.isArray(predDoc) ? predDoc : (predDoc.observations || predDoc.aiObservations || []);
  const gtDoc = JSON.parse(fs.readFileSync(gtPath, "utf8"));
  console.log(JSON.stringify(evaluatePredictionsAgainstGroundTruth(obs, gtDoc), null, 2));
}
