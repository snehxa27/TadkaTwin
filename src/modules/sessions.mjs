import crypto from "node:crypto";
import { stripDbKeys } from "../db/index.mjs";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../lib/errors.mjs";
import {
  assertValid,
  validateString,
  validateNumber,
  validateStringArray,
  parsePagination
} from "../lib/validate.mjs";

const SESSION_STATUSES = ["active", "paused", "completed", "abandoned"];
const DISH_TYPES = ["dal", "curry", "dry_sabzi", "rice", "bread", "chutney", "snack", "sweet", "beverage", "other"];

function validateRatings(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new ValidationError("ratings must be an object");
  }
  return assertValid({
    overall: validateNumber(raw.overall, "ratings.overall", { min: 1, max: 5 }),
    spice: validateNumber(raw.spice, "ratings.spice", { min: 1, max: 5 }),
    salt: validateNumber(raw.salt, "ratings.salt", { min: 1, max: 5 }),
    tanginess: validateNumber(raw.tanginess, "ratings.tanginess", { min: 1, max: 5 }),
    richness: validateNumber(raw.richness, "ratings.richness", { min: 1, max: 5 }),
    sweetness: validateNumber(raw.sweetness, "ratings.sweetness", { min: 1, max: 5 }),
    aroma: validateNumber(raw.aroma, "ratings.aroma", { min: 1, max: 5 }),
    texture: validateNumber(raw.texture, "ratings.texture", { min: 1, max: 5 })
  });
}

function validateDeviations(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || raw.length > 50) {
    throw new ValidationError("deviations must be an array of up to 50 items");
  }
  return raw.map((d, idx) => {
    if (!d || typeof d !== "object") {
      throw new ValidationError(`deviations[${idx}] must be an object`);
    }
    return assertValid({
      ingredient: validateString(d.ingredient, `deviations[${idx}].ingredient`, { required: true, max: 100 }),
      direction: validateString(d.direction, `deviations[${idx}].direction`, {
        required: true,
        enumValues: ["more", "less", "substituted", "skipped", "added"]
      }),
      reason: validateString(d.reason, `deviations[${idx}].reason`, { max: 250 })
    });
  });
}

export function createSessionsModule({ store, config, onSessionCompleted = null }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  async function saveSession(session) {
    await store.putItem(session);
    await store.putItem({
      [pkAttr]: `USER#${session.userId}`,
      [skAttr]: `SESSION#${session.createdAt}#${session.sessionId}`,
      entityType: "USER_SESSION_INDEX",
      sessionId: session.sessionId,
      userId: session.userId,
      recipeId: session.recipeId,
      title: session.title,
      cuisine: session.cuisine,
      dishType: session.dishType,
      status: session.status,
      servings: session.servings,
      ratings: session.ratings,
      deviations: session.deviations,
      expectedDurationSec: session.expectedDurationSec,
      actualDurationSec: session.actualDurationSec,
      tags: session.tags,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt
    });
  }

  async function getOwnedSession(sessionId, userId) {
    const session = await store.getItem(`SESSION#${sessionId}`, "META");
    if (!session) throw new NotFoundError("Cooking session not found");
    if (session.userId !== userId) {
      throw new ForbiddenError("You do not have access to this cooking session");
    }
    return session;
  }

  return {
    getOwnedSession,

    async start(user, body) {
      const data = assertValid({
        recipeId: validateString(body.recipeId, "recipeId", { max: 64 }),
        title: validateString(body.title, "title", { min: 2, max: 160 }),
        cuisine: validateString(body.cuisine, "cuisine", { max: 80 }),
        dishType: validateString(body.dishType, "dishType", { enumValues: DISH_TYPES }),
        servings: validateNumber(body.servings, "servings", { integer: true, min: 1, max: 50 }),
        sensoryNotes: validateString(body.sensoryNotes, "sensoryNotes", { max: 2000 }),
        tags: validateStringArray(body.tags, "tags", { maxItems: 20, maxItemLen: 40 })
      });

      let recipe = null;
      if (data.recipeId) {
        recipe = await store.getItem(`RECIPE#${data.recipeId}`, "META");
        if (!recipe) throw new NotFoundError("Linked recipe not found");
        if (recipe.visibility !== "public" && recipe.userId !== user.userId) {
          throw new ForbiddenError("Linked recipe is private");
        }
      } else if (!data.title) {
        throw new ValidationError("Either recipeId or title is required to start a cooking session");
      }

      const now = new Date().toISOString();
      const sessionId = `ses_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

      const templateStages = recipe?.stages || [
        {
          stageKey: "stg_1",
          order: 1,
          name: "Prep & mise en place",
          instruction: "Prepare ingredients and warm cooking vessel",
          expectedDurationSec: 300,
          heatLevel: "low",
          sensoryCues: ["aromatics_ready"]
        },
        {
          stageKey: "stg_2",
          order: 2,
          name: "Main cook",
          instruction: "Cook by sensory cues and taste",
          expectedDurationSec: 900,
          heatLevel: "medium",
          sensoryCues: ["aroma_bloomed", "texture_ready"]
        }
      ];

      const expectedDurationSec = templateStages.reduce((sum, s) => sum + (s.expectedDurationSec || 180), 0);

      const session = {
        [pkAttr]: `SESSION#${sessionId}`,
        [skAttr]: "META",
        entityType: "SESSION",
        sessionId,
        userId: user.userId,
        recipeId: recipe ? recipe.recipeId : null,
        title: data.title || recipe.title,
        cuisine: data.cuisine || recipe?.cuisine || "Indian",
        dishType: data.dishType || recipe?.dishType || "curry",
        servings: data.servings || recipe?.servings || 2,
        status: "active",
        startedAt: now,
        pausedAt: null,
        endedAt: null,
        totalPausedMs: 0,
        expectedDurationSec,
        actualDurationSec: null,
        activeStageIndex: 0,
        sensoryNotes: data.sensoryNotes || "",
        ratings: null,
        deviations: [],
        tags: data.tags || recipe?.tags || [],
        createdAt: now,
        updatedAt: now
      };

      await saveSession(session);

      // Initialize stage tracking items for this session
      const initializedStages = [];
      for (let i = 0; i < templateStages.length; i++) {
        const s = templateStages[i];
        const stageId = `stg_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
        const orderPadded = String(i + 1).padStart(3, "0");
        const stageItem = {
          [pkAttr]: `SESSION#${sessionId}`,
          [skAttr]: `STAGE#${orderPadded}#${stageId}`,
          entityType: "SESSION_STAGE",
          stageId,
          sessionId,
          userId: user.userId,
          order: i + 1,
          name: s.name,
          instruction: s.instruction,
          status: i === 0 ? "in_progress" : "pending",
          heatLevel: s.heatLevel || "medium",
          expectedDurationSec: s.expectedDurationSec || 180,
          actualDurationSec: null,
          expectedCues: s.sensoryCues || [],
          confirmedCues: [],
          dadiTip: s.dadiTip || null,
          notes: "",
          startedAt: i === 0 ? now : null,
          completedAt: null,
          updatedAt: now
        };
        await store.putItem(stageItem);
        initializedStages.push(stripDbKeys(stageItem, pkAttr, skAttr));
      }

      return {
        ...stripDbKeys(session, pkAttr, skAttr),
        stages: initializedStages
      };
    },

    async list(user, query = {}) {
      const { limit, offset } = parsePagination(query);
      const status = query.status ? String(query.status) : null;
      if (status && !SESSION_STATUSES.includes(status)) {
        throw new ValidationError(`status must be one of: ${SESSION_STATUSES.join(", ")}`);
      }

      const items = await store.queryByPk(`USER#${user.userId}`, {
        skPrefix: "SESSION#",
        limit: 500,
        scanForward: false
      });

      const filtered = items
        .map((s) => stripDbKeys(s, pkAttr, skAttr))
        .filter((s) => (!status || s.status === status));

      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        limit,
        offset
      };
    },

    async getById(sessionId, user) {
      const session = await getOwnedSession(sessionId, user.userId);
      const [stages, frames] = await Promise.all([
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 }),
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "FRAME#", limit: 200 })
      ]);

      const completedStages = stages.filter((s) => s.status === "completed" || s.status === "skipped").length;
      return {
        ...stripDbKeys(session, pkAttr, skAttr),
        progressPct: stages.length > 0 ? Math.round((completedStages / stages.length) * 100) : 0,
        stages: stages.map((s) => stripDbKeys(s, pkAttr, skAttr)),
        frames: frames.map((f) => stripDbKeys(f, pkAttr, skAttr))
      };
    },

    async update(sessionId, user, body) {
      const session = await getOwnedSession(sessionId, user.userId);
      const data = assertValid({
        title: validateString(body.title, "title", { min: 2, max: 160 }),
        servings: validateNumber(body.servings, "servings", { integer: true, min: 1, max: 50 }),
        sensoryNotes: validateString(body.sensoryNotes, "sensoryNotes", { max: 2000 }),
        tags: validateStringArray(body.tags, "tags", { maxItems: 20, maxItemLen: 40 })
      });
      const ratings = validateRatings(body.ratings);
      const deviations = validateDeviations(body.deviations);

      const updated = {
        ...session,
        ...data,
        ...(ratings !== undefined ? { ratings: { ...(session.ratings || {}), ...ratings } } : {}),
        ...(deviations !== undefined ? { deviations } : {}),
        updatedAt: new Date().toISOString()
      };
      await saveSession(updated);
      return stripDbKeys(updated, pkAttr, skAttr);
    },

    async pause(sessionId, user) {
      const session = await getOwnedSession(sessionId, user.userId);
      if (session.status !== "active") {
        throw new ConflictError(`Cannot pause session in "${session.status}" state`);
      }
      const now = new Date().toISOString();
      const updated = { ...session, status: "paused", pausedAt: now, updatedAt: now };
      await saveSession(updated);
      return stripDbKeys(updated, pkAttr, skAttr);
    },

    async resume(sessionId, user) {
      const session = await getOwnedSession(sessionId, user.userId);
      if (session.status !== "paused") {
        throw new ConflictError(`Cannot resume session in "${session.status}" state`);
      }
      const nowMs = Date.now();
      const pausedMs = session.pausedAt ? Math.max(0, nowMs - Date.parse(session.pausedAt)) : 0;
      const now = new Date(nowMs).toISOString();
      const updated = {
        ...session,
        status: "active",
        pausedAt: null,
        totalPausedMs: (session.totalPausedMs || 0) + pausedMs,
        updatedAt: now
      };
      await saveSession(updated);
      return stripDbKeys(updated, pkAttr, skAttr);
    },

    async complete(sessionId, user, body = {}) {
      const session = await getOwnedSession(sessionId, user.userId);
      if (session.status === "completed" || session.status === "abandoned") {
        throw new ConflictError(`Session is already ${session.status}`);
      }

      const data = assertValid({
        status: validateString(body.status ?? "completed", "status", { enumValues: ["completed", "abandoned"] }),
        sensoryNotes: validateString(body.sensoryNotes, "sensoryNotes", { max: 2000 }),
        actualDurationSec: validateNumber(body.actualDurationSec, "actualDurationSec", {
          integer: true,
          min: 1,
          max: 86400
        })
      });
      const ratings = validateRatings(body.ratings);
      const deviations = validateDeviations(body.deviations);

      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const extraPause = session.status === "paused" && session.pausedAt
        ? Math.max(0, nowMs - Date.parse(session.pausedAt))
        : 0;
      const elapsedSec = Math.max(
        1,
        Math.round((nowMs - Date.parse(session.startedAt) - (session.totalPausedMs || 0) - extraPause) / 1000)
      );

      const updated = {
        ...session,
        status: data.status,
        endedAt: now,
        pausedAt: null,
        totalPausedMs: (session.totalPausedMs || 0) + extraPause,
        actualDurationSec: data.actualDurationSec ?? elapsedSec,
        ...(data.sensoryNotes !== undefined ? { sensoryNotes: data.sensoryNotes } : {}),
        ...(ratings !== undefined ? { ratings: { ...(session.ratings || {}), ...ratings } } : {}),
        ...(deviations !== undefined ? { deviations } : {}),
        updatedAt: now
      };

      await saveSession(updated);

      let dnaSummary = null;
      if (data.status === "completed" && onSessionCompleted) {
        dnaSummary = await onSessionCompleted(user.userId);
      }

      return {
        ...stripDbKeys(updated, pkAttr, skAttr),
        ...(dnaSummary ? { cookingDnaUpdated: true } : {})
      };
    },

    async remove(sessionId, user) {
      const session = await getOwnedSession(sessionId, user.userId);
      const [stages, frames, observations] = await Promise.all([
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 }),
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "FRAME#", limit: 200 }),
        store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "OBS#", limit: 500 })
      ]);

      await Promise.all([
        store.deleteItem(`SESSION#${sessionId}`, "META"),
        store.deleteItem(`USER#${user.userId}`, `SESSION#${session.createdAt}#${sessionId}`),
        ...stages.map((s) => store.deleteItem(s[pkAttr], s[skAttr])),
        ...frames.map((f) => store.deleteItem(f[pkAttr], f[skAttr])),
        ...observations.map((o) => store.deleteItem(o[pkAttr], o[skAttr]))
      ]);

      return { deleted: true, sessionId };
    }
  };
}
