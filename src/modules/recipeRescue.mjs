import crypto from "node:crypto";
import { RESCUE_PLAYBOOK } from "../data/rescuePlaybook.mjs";
import { stripDbKeys } from "../db/index.mjs";
import { ForbiddenError, NotFoundError, ValidationError } from "../lib/errors.mjs";
import {
  assertValid,
  validateString,
  validateBoolean,
  validateStringArray,
  parsePagination
} from "../lib/validate.mjs";

const DISH_TYPES = ["dal", "curry", "dry_sabzi", "rice", "bread", "chutney", "snack", "sweet", "beverage", "other"];

const PROBLEM_ALIASES = {
  salty: "too_salty",
  namak: "too_salty",
  spicy: "too_spicy",
  mirch: "too_spicy",
  burnt: "burnt_bottom",
  scorched: "burnt_bottom",
  jal: "burnt_bottom",
  curdled: "curdled_yogurt",
  split: "curdled_yogurt",
  dahi_phat: "curdled_yogurt",
  watery: "too_watery",
  runny: "too_watery",
  thin: "too_watery",
  thick: "too_thick",
  clumpy: "too_thick",
  raw: "raw_masala_smell",
  kaccha: "raw_masala_smell",
  undercooked: "undercooked",
  hard_veg: "undercooked",
  hard_dal: "undercooked_dal",
  overcooked: "overcooked",
  mushy: "overcooked",
  over_soft: "overcooked",
  gal_gaya: "overcooked",
  mushy_rice: "sticky_rice",
  sour: "too_sour",
  khatta: "too_sour",
  feeka: "bland",
  tasteless: "bland"
};

export function resolveRescueProblem(problemInput = "", symptomText = "") {
  const key = String(problemInput || "").toLowerCase().trim().replace(/\s+/g, "_");
  if (RESCUE_PLAYBOOK[key]) return key;
  if (PROBLEM_ALIASES[key]) return PROBLEM_ALIASES[key];

  const text = `${problemInput} ${symptomText}`.toLowerCase();
  for (const [alias, target] of Object.entries(PROBLEM_ALIASES)) {
    if (text.includes(alias.replace(/_/g, " "))) return target;
  }
  return null;
}

const DEFAULT_WHY_BY_PROBLEM = {
  too_salty: "Absorbs or dilutes dissolved sodium ions so perceived saltiness drops back into balance.",
  too_spicy: "Capsaicin is fat-soluble and buffered by dairy, acid, or subtle sweetness.",
  burnt_bottom: "Separates unburnt top layers before bitter pyrolysis compounds spread through the dish.",
  curdled_yogurt: "Starch slurry or gentle blending re-suspends separated milk proteins into a smooth emulsion.",
  too_watery: "Evaporates excess free water or binds it with natural starch.",
  too_thick: "Hot water integrates smoothly into starch/fat emulsions without shocking spice aromatics.",
  raw_masala_smell: "Sustained low-medium heat cooks off volatile raw sulfur and starch notes.",
  undercooked_dal: "Moist heat softens seed-coat pectin once acidic ingredients are kept out.",
  undercooked: "Covered steam transfers heat evenly into firm cores without scorching.",
  overcooked: "Halts carryover cooking and restores texture contrast or repurposes softness intentionally.",
  sticky_rice: "Venting surface steam lets gelatinized surface starch firm up instead of gluing grains.",
  too_sour: "Small sweetness and fat round out harsh organic acids on the palate.",
  bland: "Aromatics, salt, and bright acid unlock flat flavors immediately."
};

function enrichFix(fix, problemKey) {
  return {
    ...fix,
    whyItHelps: fix.whyItHelps || DEFAULT_WHY_BY_PROBLEM[problemKey] || "Rebalances flavor or texture using standard culinary chemistry.",
    limitations: fix.limitations || fix.tradeoff || "Taste in small increments; severe cases may still alter original dish balance."
  };
}

export function diagnoseCookingProblem({ problem, dishType = "curry", pantryItems = [], symptoms = "" }) {
  const resolvedKey = resolveRescueProblem(problem, symptoms);
  if (!resolvedKey) {
    throw new ValidationError(
      `Unrecognized cooking problem. Supported problems: ${Object.keys(RESCUE_PLAYBOOK).join(", ")}`
    );
  }

  const entry = RESCUE_PLAYBOOK[resolvedKey];
  const normalizedPantry = new Set(pantryItems.map((p) => p.toLowerCase().trim()));

  const rankedFixes = entry.fixes
    .filter((fix) => !dishType || dishType === "other" || fix.dishTypes.includes(dishType))
    .map((fix) => {
      const missingPantry = normalizedPantry.size > 0
        ? fix.requiredPantry.filter((req) => !normalizedPantry.has(req))
        : [];
      const pantryReady = normalizedPantry.size === 0 || missingPantry.length === 0;
      const effWeight = fix.effectiveness === "high" ? 30 : fix.effectiveness === "medium" ? 20 : 10;
      const score = effWeight + (pantryReady ? 25 : 0) - fix.recoveryTimeMin;
      return {
        ...enrichFix(fix, resolvedKey),
        pantryReady,
        missingPantry,
        rankScore: score
      };
    })
    .sort((a, b) => b.rankScore - a.rankScore);

  const finalFixes = rankedFixes.length > 0 ? rankedFixes : entry.fixes.map((f) => ({
    ...enrichFix(f, resolvedKey),
    pantryReady: true,
    missingPantry: [],
    note: `Adapted general fix (verify compatibility with ${dishType})`
  }));

  return {
    engine: "recipe_rescue_playbook_v2",
    problemKey: resolvedKey,
    label: entry.label,
    dishType,
    urgency: entry.urgency,
    immediateAction: entry.immediateAction,
    recommendedFixes: finalFixes
  };
}

export function createRecipeRescueModule({ store, config, onRescueFeedback = null }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  return {
    listProblems() {
      return Object.entries(RESCUE_PLAYBOOK).map(([key, v]) => ({
        problemKey: key,
        label: v.label,
        urgency: v.urgency,
        fixCount: v.fixes.length
      }));
    },

    async diagnose(body, user = null) {
      const data = assertValid({
        problem: validateString(body.problem, "problem", { max: 80 }),
        symptoms: validateString(body.symptoms, "symptoms", { max: 500 }),
        dishType: validateString(body.dishType ?? "curry", "dishType", { enumValues: DISH_TYPES }),
        sessionId: validateString(body.sessionId, "sessionId", { max: 64 }),
        stageId: validateString(body.stageId, "stageId", { max: 64 }),
        pantryItems: validateStringArray(body.pantryItems ?? [], "pantryItems", { maxItems: 40, maxItemLen: 60 })
      });

      if (!data.problem && !data.symptoms) {
        throw new ValidationError("Provide either problem or symptoms to diagnose");
      }

      if (user && data.sessionId) {
        const session = await store.getItem(`SESSION#${data.sessionId}`, "META");
        if (!session) throw new ValidationError("Referenced sessionId not found");
        if (session.userId !== user.userId) {
          throw new ForbiddenError("You do not own the referenced cooking session");
        }
        if (data.stageId) {
          const stages = await store.queryByPk(`SESSION#${data.sessionId}`, { skPrefix: "STAGE#", limit: 100 });
          if (!stages.some((s) => s.stageId === data.stageId)) {
            throw new ValidationError("Referenced stageId does not belong to this session");
          }
        }
      }

      const diagnosis = diagnoseCookingProblem({
        problem: data.problem || "",
        symptoms: data.symptoms || "",
        dishType: data.dishType,
        pantryItems: data.pantryItems
      });

      if (!user) {
        return { ...diagnosis, saved: false };
      }

      const now = new Date().toISOString();
      const rescueId = `rsc_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const record = {
        [pkAttr]: `RESCUE#${rescueId}`,
        [skAttr]: "META",
        entityType: "RESCUE_EVENT",
        rescueId,
        userId: user.userId,
        sessionId: data.sessionId || null,
        stageId: data.stageId || null,
        problemKey: diagnosis.problemKey,
        dishType: diagnosis.dishType,
        urgency: diagnosis.urgency,
        symptoms: data.symptoms || "",
        topFixId: diagnosis.recommendedFixes[0]?.id || null,
        appliedFixId: null,
        worked: null,
        feedbackNotes: null,
        createdAt: now,
        updatedAt: now
      };

      await store.putItem(record);
      await store.putItem({
        ...record,
        [pkAttr]: `USER#${user.userId}`,
        [skAttr]: `RESCUE#${now}#${rescueId}`,
        entityType: "USER_RESCUE_INDEX"
      });

      return {
        rescueId,
        saved: true,
        ...diagnosis
      };
    },

    async history(user, query = {}) {
      const { limit, offset } = parsePagination(query);
      const items = await store.queryByPk(`USER#${user.userId}`, {
        skPrefix: "RESCUE#",
        limit: 500,
        scanForward: false
      });
      const clean = items.map((i) => stripDbKeys(i, pkAttr, skAttr));
      return {
        items: clean.slice(offset, offset + limit),
        total: clean.length,
        limit,
        offset
      };
    },

    async submitFeedback(rescueId, user, body) {
      const existing = await store.getItem(`RESCUE#${rescueId}`, "META");
      if (!existing) throw new NotFoundError("Rescue event not found");
      if (existing.userId !== user.userId) {
        throw new ForbiddenError("You can only submit feedback on your own rescue events");
      }

      const data = assertValid({
        worked: validateBoolean(body.worked, "worked", { required: true }),
        appliedFixId: validateString(body.appliedFixId, "appliedFixId", { max: 80 }),
        feedbackNotes: validateString(body.feedbackNotes, "feedbackNotes", { max: 500 })
      });

      const now = new Date().toISOString();
      const updated = {
        ...existing,
        worked: data.worked,
        appliedFixId: data.appliedFixId || existing.topFixId,
        feedbackNotes: data.feedbackNotes || null,
        updatedAt: now
      };

      await store.putItem(updated);
      await store.putItem({
        ...updated,
        [pkAttr]: `USER#${user.userId}`,
        [skAttr]: `RESCUE#${existing.createdAt}#${rescueId}`,
        entityType: "USER_RESCUE_INDEX"
      });

      if (onRescueFeedback) {
        await onRescueFeedback(user.userId);
      }

      return stripDbKeys(updated, pkAttr, skAttr);
    }
  };
}
