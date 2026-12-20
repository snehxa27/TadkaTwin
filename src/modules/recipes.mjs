import crypto from "node:crypto";
import { stripDbKeys } from "../db/index.mjs";
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "../lib/errors.mjs";
import {
  assertValid,
  validateString,
  validateNumber,
  validateStringArray,
  parsePagination
} from "../lib/validate.mjs";

const DIFFICULTIES = ["easy", "medium", "hard"];
const VISIBILITIES = ["private", "public"];
const DISH_TYPES = ["dal", "curry", "dry_sabzi", "rice", "bread", "chutney", "snack", "sweet", "beverage", "other"];
const HEAT_LEVELS = ["sim", "low", "medium", "medium_high", "high", "off"];
const PROVENANCE_TYPES = ["visually_observed", "user_confirmed", "estimated", "user_supplied"];
const QUANTITY_CONFIDENCES = ["high", "medium", "low", "none"];

function sanitizeEvidenceRefs(raw, maxItems = 12) {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  return raw
    .filter((r) => r && typeof r === "object")
    .slice(0, maxItems)
    .map((r) => ({
      ...(r.observationId ? { observationId: String(r.observationId).slice(0, 64) } : {}),
      ...(r.frameId ? { frameId: String(r.frameId).slice(0, 64) } : {}),
      timestampSec: Number.isFinite(Number(r.timestampSec)) ? Number(r.timestampSec) : 0,
      timestampFormatted: String(r.timestampFormatted || "00:00.0").slice(0, 20),
      ...(r.category ? { category: String(r.category).slice(0, 32) } : {}),
      ...(r.label ? { label: String(r.label).slice(0, 100) } : {}),
      ...(r.verificationStatus ? { verificationStatus: String(r.verificationStatus).slice(0, 24) } : {}),
      ...(Number.isFinite(Number(r.confidence)) ? { confidence: Number(r.confidence) } : {})
    }));
}

function sanitizeSourceVideo(raw) {
  if (!raw || typeof raw !== "object") return undefined;
  if (!raw.mediaId) return undefined;
  return {
    mediaId: String(raw.mediaId).slice(0, 64),
    fileName: raw.fileName ? String(raw.fileName).slice(0, 180) : null,
    modelId: raw.modelId ? String(raw.modelId).slice(0, 80) : null,
    modelVersion: raw.modelVersion ? String(raw.modelVersion).slice(0, 120) : null,
    generatedByRule: raw.generatedByRule ? String(raw.generatedByRule).slice(0, 80) : "recipe_draft_assembler_v1",
    confirmedCount: Math.max(0, Number.parseInt(raw.confirmedCount ?? 0, 10) || 0),
    correctedCount: Math.max(0, Number.parseInt(raw.correctedCount ?? 0, 10) || 0),
    rejectedExcludedCount: Math.max(0, Number.parseInt(raw.rejectedExcludedCount ?? 0, 10) || 0),
    unverifiedExcludedCount: Math.max(0, Number.parseInt(raw.unverifiedExcludedCount ?? 0, 10) || 0),
    confirmedUtensils: Array.isArray(raw.confirmedUtensils)
      ? raw.confirmedUtensils.map((u) => String(u).trim().slice(0, 60)).filter(Boolean).slice(0, 20)
      : []
  };
}

function validateIngredients(raw) {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 80) {
    throw new ValidationError("ingredients must be a non-empty array of up to 80 items");
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== "object") {
      throw new ValidationError(`ingredients[${idx}] must be an object`);
    }
    const v = assertValid({
      name: validateString(item.name, `ingredients[${idx}].name`, { required: true, min: 1, max: 120 }),
      quantity: validateNumber(item.quantity, `ingredients[${idx}].quantity`, { min: 0, max: 100000 }),
      unit: validateString(item.unit, `ingredients[${idx}].unit`, { max: 40 }),
      andaazUnit: validateString(item.andaazUnit, `ingredients[${idx}].andaazUnit`, { max: 60 }),
      familyMeasurement: validateString(item.familyMeasurement, `ingredients[${idx}].familyMeasurement`, { max: 100 }),
      notes: validateString(item.notes, `ingredients[${idx}].notes`, { max: 200 }),
      category: validateString(item.category, `ingredients[${idx}].category`, { max: 40 }),
      provenance: validateString(item.provenance, `ingredients[${idx}].provenance`, { enumValues: PROVENANCE_TYPES }),
      quantitySource: validateString(item.quantitySource, `ingredients[${idx}].quantitySource`, { enumValues: PROVENANCE_TYPES }),
      quantityConfidence: validateString(item.quantityConfidence, `ingredients[${idx}].quantityConfidence`, { enumValues: QUANTITY_CONFIDENCES }),
      quantityEstimateLabel: validateString(item.quantityEstimateLabel, `ingredients[${idx}].quantityEstimateLabel`, { max: 120 })
    });
    const evidenceRefs = sanitizeEvidenceRefs(item.evidenceRefs, 10);
    return {
      name: v.name,
      quantity: v.quantity ?? null,
      unit: v.unit || null,
      andaazUnit: v.andaazUnit || null,
      familyMeasurement: v.familyMeasurement || null,
      notes: v.notes || null,
      category: v.category || "other",
      ...(v.provenance ? { provenance: v.provenance } : {}),
      ...(v.quantitySource ? { quantitySource: v.quantitySource } : {}),
      ...(v.quantityConfidence ? { quantityConfidence: v.quantityConfidence } : {}),
      ...(v.quantityEstimateLabel ? { quantityEstimateLabel: v.quantityEstimateLabel } : {}),
      ...(evidenceRefs ? { evidenceRefs } : {})
    };
  });
}

function validateStages(raw) {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 40) {
    throw new ValidationError("stages must be a non-empty array of up to 40 steps");
  }
  return raw.map((stage, idx) => {
    if (!stage || typeof stage !== "object") {
      throw new ValidationError(`stages[${idx}] must be an object`);
    }
    const v = assertValid({
      name: validateString(stage.name, `stages[${idx}].name`, { required: true, min: 2, max: 120 }),
      instruction: validateString(stage.instruction, `stages[${idx}].instruction`, { required: true, min: 3, max: 1500 }),
      expectedDurationSec: validateNumber(stage.expectedDurationSec, `stages[${idx}].expectedDurationSec`, {
        integer: true,
        min: 5,
        max: 43200
      }),
      heatLevel: validateString(stage.heatLevel, `stages[${idx}].heatLevel`, { enumValues: HEAT_LEVELS }),
      sensoryCues: validateStringArray(stage.sensoryCues, `stages[${idx}].sensoryCues`, {
        maxItems: 15,
        maxItemLen: 120
      }),
      dadiTip: validateString(stage.dadiTip, `stages[${idx}].dadiTip`, { max: 300 }),
      provenance: validateString(stage.provenance, `stages[${idx}].provenance`, { enumValues: PROVENANCE_TYPES })
    });
    const evidenceRefs = sanitizeEvidenceRefs(stage.evidenceRefs, 15);
    return {
      stageKey: `stg_${idx + 1}`,
      order: idx + 1,
      name: v.name,
      instruction: v.instruction,
      expectedDurationSec: v.expectedDurationSec ?? 180,
      heatLevel: v.heatLevel || "medium",
      sensoryCues: v.sensoryCues || [],
      dadiTip: v.dadiTip || null,
      ...(v.provenance ? { provenance: v.provenance } : {}),
      ...(evidenceRefs ? { evidenceRefs } : {})
    };
  });
}

export function scaleRecipeIngredients(recipe, targetServings) {
  const baseServings = recipe.servings || 2;
  const factor = targetServings / baseServings;
  return {
    ...recipe,
    scaledFromServings: baseServings,
    servings: targetServings,
    scaleFactor: Number(factor.toFixed(3)),
    ingredients: (recipe.ingredients || []).map((ing) => {
      const intuitiveLabel = ing.familyMeasurement || ing.andaazUnit;
      return {
        ...ing,
        originalQuantity: ing.quantity,
        quantity: ing.quantity !== null && ing.quantity !== undefined
          ? Number((ing.quantity * factor).toFixed(2))
          : null,
        scaledNote: intuitiveLabel
          ? `Preserve family cue "${intuitiveLabel}" (~${factor.toFixed(1)}x) and adjust by sensory taste`
          : undefined
      };
    })
  };
}

export function createRecipesModule({ store, config }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  function toSummary(recipe) {
    return {
      [pkAttr]: `USER#${recipe.userId}`,
      [skAttr]: `RECIPE#${recipe.recipeId}`,
      entityType: "USER_RECIPE_INDEX",
      recipeId: recipe.recipeId,
      userId: recipe.userId,
      title: recipe.title,
      description: recipe.description,
      cuisine: recipe.cuisine,
      dishType: recipe.dishType,
      difficulty: recipe.difficulty,
      servings: recipe.servings,
      prepTimeMin: recipe.prepTimeMin,
      cookTimeMin: recipe.cookTimeMin,
      visibility: recipe.visibility,
      lineage: recipe.lineage,
      tags: recipe.tags,
      ingredientNames: (recipe.ingredients || []).map((i) => i.name),
      ...(recipe.sourceVideo ? { sourceVideo: recipe.sourceVideo } : {}),
      createdAt: recipe.createdAt,
      updatedAt: recipe.updatedAt
    };
  }

  return {
    async create(user, body) {
      const base = assertValid({
        title: validateString(body.title, "title", { required: true, min: 2, max: 160 }),
        description: validateString(body.description, "description", { max: 2000 }),
        cuisine: validateString(body.cuisine, "cuisine", { max: 80 }),
        dishType: validateString(body.dishType, "dishType", { enumValues: DISH_TYPES }),
        difficulty: validateString(body.difficulty, "difficulty", { enumValues: DIFFICULTIES }),
        servings: validateNumber(body.servings ?? 2, "servings", { integer: true, min: 1, max: 50 }),
        prepTimeMin: validateNumber(body.prepTimeMin ?? 15, "prepTimeMin", { integer: true, min: 0, max: 1440 }),
        cookTimeMin: validateNumber(body.cookTimeMin ?? 30, "cookTimeMin", { integer: true, min: 1, max: 1440 }),
        visibility: validateString(body.visibility ?? "private", "visibility", { enumValues: VISIBILITIES }),
        lineage: validateString(body.lineage, "lineage", { max: 160 }),
        tags: validateStringArray(body.tags ?? [], "tags", { maxItems: 20, maxItemLen: 40 })
      });

      const ingredients = validateIngredients(body.ingredients);
      if (!ingredients) {
        throw new ValidationError("ingredients is required");
      }
      const stages = validateStages(body.stages);
      if (!stages) {
        throw new ValidationError("stages is required");
      }

      const sourceVideo = sanitizeSourceVideo(body.sourceVideo);
      const now = new Date().toISOString();
      const recipeId = `rcp_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      const recipe = {
        [pkAttr]: `RECIPE#${recipeId}`,
        [skAttr]: "META",
        entityType: "RECIPE",
        recipeId,
        userId: user.userId,
        authorName: user.name,
        title: base.title,
        description: base.description || "",
        cuisine: base.cuisine || "Indian",
        dishType: base.dishType || "curry",
        difficulty: base.difficulty || "medium",
        servings: base.servings,
        prepTimeMin: base.prepTimeMin,
        cookTimeMin: base.cookTimeMin,
        visibility: base.visibility,
        lineage: base.lineage || null,
        tags: base.tags || [],
        ingredients,
        stages,
        ...(sourceVideo ? { sourceVideo } : {}),
        createdAt: now,
        updatedAt: now
      };

      await store.putItem(recipe);
      await store.putItem(toSummary(recipe));
      return stripDbKeys(recipe, pkAttr, skAttr);
    },

    async list(user, query = {}) {
      const { limit, offset } = parsePagination(query);
      const scope = query.scope || (user ? "mine" : "public");
      if (scope === "mine" && !user) {
        throw new UnauthorizedError("Authentication is required when scope=mine");
      }

      let items;
      if (scope === "mine") {
        items = await store.queryByPk(`USER#${user.userId}`, { skPrefix: "RECIPE#", limit: 500 });
      } else {
        const all = await store.scanByEntityType("RECIPE", { limit: 500 });
        items = all.filter((r) => r.visibility === "public" || (user && r.userId === user.userId));
      }

      const q = query.q ? String(query.q).toLowerCase().trim() : "";
      const cuisine = query.cuisine ? String(query.cuisine).toLowerCase().trim() : "";
      const dishType = query.dishType ? String(query.dishType).toLowerCase().trim() : "";
      const difficulty = query.difficulty ? String(query.difficulty).toLowerCase().trim() : "";
      const tag = query.tag ? String(query.tag).toLowerCase().trim() : "";
      const ingredient = query.ingredient ? String(query.ingredient).toLowerCase().trim() : "";

      const filtered = items
        .map((r) => stripDbKeys(r, pkAttr, skAttr))
        .filter((r) => {
          const ingNames = r.ingredientNames || (r.ingredients || []).map((i) => i.name);
          if (q) {
            const haystack = `${r.title} ${r.description || ""} ${r.lineage || ""} ${(r.tags || []).join(" ")} ${ingNames.join(" ")}`.toLowerCase();
            if (!haystack.includes(q)) return false;
          }
          if (ingredient && !ingNames.some((n) => String(n).toLowerCase().includes(ingredient))) return false;
          if (cuisine && (r.cuisine || "").toLowerCase() !== cuisine) return false;
          if (dishType && (r.dishType || "").toLowerCase() !== dishType) return false;
          if (difficulty && (r.difficulty || "").toLowerCase() !== difficulty) return false;
          if (tag && !(r.tags || []).some((t) => t.toLowerCase() === tag)) return false;
          return true;
        })
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        limit,
        offset
      };
    },

    async getById(recipeId, user = null, query = {}) {
      const recipe = await store.getItem(`RECIPE#${recipeId}`, "META");
      if (!recipe) throw new NotFoundError("Recipe not found");
      if (recipe.visibility !== "public" && (!user || recipe.userId !== user.userId)) {
        throw new ForbiddenError("This recipe is private");
      }
      const clean = stripDbKeys(recipe, pkAttr, skAttr);
      if (query.servings !== undefined) {
        const { servings } = assertValid({
          servings: validateNumber(query.servings, "servings", { integer: true, min: 1, max: 50 })
        });
        return scaleRecipeIngredients(clean, servings);
      }
      return clean;
    },

    async scale(recipeId, user = null, body = {}) {
      const { servings } = assertValid({
        servings: validateNumber(body.servings, "servings", { required: true, integer: true, min: 1, max: 50 })
      });
      return this.getById(recipeId, user, { servings });
    },

    async update(recipeId, user, body) {
      const existing = await store.getItem(`RECIPE#${recipeId}`, "META");
      if (!existing) throw new NotFoundError("Recipe not found");
      if (existing.userId !== user.userId) {
        throw new ForbiddenError("Only the recipe owner can update this recipe");
      }

      const patch = assertValid({
        title: validateString(body.title, "title", { min: 2, max: 160 }),
        description: validateString(body.description, "description", { max: 2000 }),
        cuisine: validateString(body.cuisine, "cuisine", { max: 80 }),
        dishType: validateString(body.dishType, "dishType", { enumValues: DISH_TYPES }),
        difficulty: validateString(body.difficulty, "difficulty", { enumValues: DIFFICULTIES }),
        servings: validateNumber(body.servings, "servings", { integer: true, min: 1, max: 50 }),
        prepTimeMin: validateNumber(body.prepTimeMin, "prepTimeMin", { integer: true, min: 0, max: 1440 }),
        cookTimeMin: validateNumber(body.cookTimeMin, "cookTimeMin", { integer: true, min: 1, max: 1440 }),
        visibility: validateString(body.visibility, "visibility", { enumValues: VISIBILITIES }),
        lineage: validateString(body.lineage, "lineage", { max: 160 }),
        tags: validateStringArray(body.tags, "tags", { maxItems: 20, maxItemLen: 40 })
      });

      const ingredients = body.ingredients !== undefined ? validateIngredients(body.ingredients) : existing.ingredients;
      const stages = body.stages !== undefined ? validateStages(body.stages) : existing.stages;

      const updated = {
        ...existing,
        ...patch,
        ingredients,
        stages,
        updatedAt: new Date().toISOString()
      };

      await store.putItem(updated);
      await store.putItem(toSummary(updated));
      return stripDbKeys(updated, pkAttr, skAttr);
    },

    async remove(recipeId, user) {
      const existing = await store.getItem(`RECIPE#${recipeId}`, "META");
      if (!existing) throw new NotFoundError("Recipe not found");
      if (existing.userId !== user.userId) {
        throw new ForbiddenError("Only the recipe owner can delete this recipe");
      }
      await store.deleteItem(`RECIPE#${recipeId}`, "META");
      await store.deleteItem(`USER#${user.userId}`, `RECIPE#${recipeId}`);
      return { deleted: true, recipeId };
    }
  };
}
