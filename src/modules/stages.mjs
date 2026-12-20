import crypto from "node:crypto";
import { stripDbKeys } from "../db/index.mjs";
import { ConflictError, NotFoundError } from "../lib/errors.mjs";
import {
  assertValid,
  validateString,
  validateNumber,
  validateStringArray
} from "../lib/validate.mjs";

const STAGE_STATUSES = ["pending", "in_progress", "completed", "skipped", "rescued"];
const HEAT_LEVELS = ["sim", "low", "medium", "medium_high", "high", "off"];

const VALID_TRANSITIONS = {
  pending: ["in_progress", "skipped"],
  in_progress: ["completed", "skipped", "rescued"],
  rescued: ["in_progress", "completed"],
  completed: ["rescued"],
  skipped: ["in_progress"]
};

export function createStagesModule({ store, config, sessionsModule }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  function assertSessionMutable(session) {
    if (session.status === "completed" || session.status === "abandoned") {
      throw new ConflictError(`Cannot modify stages of a ${session.status} session`);
    }
  }

  async function findStage(sessionId, stageId) {
    const stages = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 });
    const stage = stages.find((s) => s.stageId === stageId);
    if (!stage) throw new NotFoundError("Cooking stage not found in this session");
    return { stage, allStages: stages };
  }

  return {
    async list(sessionId, user) {
      await sessionsModule.getOwnedSession(sessionId, user.userId);
      const stages = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 });
      const completedCount = stages.filter((s) => s.status === "completed" || s.status === "skipped").length;
      const totalExpectedSec = stages.reduce((sum, s) => sum + (s.expectedDurationSec || 0), 0);
      const totalActualSec = stages.reduce((sum, s) => sum + (s.actualDurationSec || 0), 0);

      return {
        sessionId,
        progressPct: stages.length > 0 ? Math.round((completedCount / stages.length) * 100) : 0,
        totalExpectedSec,
        totalActualSec,
        stages: stages.map((s) => stripDbKeys(s, pkAttr, skAttr))
      };
    },

    async add(sessionId, user, body) {
      const session = await sessionsModule.getOwnedSession(sessionId, user.userId);
      assertSessionMutable(session);

      const data = assertValid({
        name: validateString(body.name, "name", { required: true, min: 2, max: 120 }),
        instruction: validateString(body.instruction, "instruction", { required: true, min: 2, max: 1500 }),
        heatLevel: validateString(body.heatLevel ?? "medium", "heatLevel", { enumValues: HEAT_LEVELS }),
        expectedDurationSec: validateNumber(body.expectedDurationSec ?? 180, "expectedDurationSec", {
          integer: true,
          min: 5,
          max: 43200
        }),
        expectedCues: validateStringArray(body.expectedCues ?? [], "expectedCues", { maxItems: 15, maxItemLen: 120 }),
        dadiTip: validateString(body.dadiTip, "dadiTip", { max: 300 })
      });

      const existing = await store.queryByPk(`SESSION#${sessionId}`, { skPrefix: "STAGE#", limit: 100 });
      const maxOrder = existing.reduce((m, s) => Math.max(m, s.order || 0), 0);
      const nextOrder = maxOrder + 1;
      const stageId = `stg_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
      const now = new Date().toISOString();

      const item = {
        [pkAttr]: `SESSION#${sessionId}`,
        [skAttr]: `STAGE#${String(nextOrder).padStart(3, "0")}#${stageId}`,
        entityType: "SESSION_STAGE",
        stageId,
        sessionId,
        userId: user.userId,
        order: nextOrder,
        name: data.name,
        instruction: data.instruction,
        status: "pending",
        heatLevel: data.heatLevel,
        expectedDurationSec: data.expectedDurationSec,
        actualDurationSec: null,
        expectedCues: data.expectedCues,
        confirmedCues: [],
        dadiTip: data.dadiTip || null,
        notes: "",
        startedAt: null,
        completedAt: null,
        updatedAt: now
      };
      await store.putItem(item);
      return stripDbKeys(item, pkAttr, skAttr);
    },

    async update(sessionId, stageId, user, body) {
      const session = await sessionsModule.getOwnedSession(sessionId, user.userId);
      assertSessionMutable(session);
      const { stage, allStages } = await findStage(sessionId, stageId);

      const data = assertValid({
        status: validateString(body.status, "status", { enumValues: STAGE_STATUSES }),
        heatLevel: validateString(body.heatLevel, "heatLevel", { enumValues: HEAT_LEVELS }),
        notes: validateString(body.notes, "notes", { max: 1000 }),
        actualDurationSec: validateNumber(body.actualDurationSec, "actualDurationSec", {
          integer: true,
          min: 1,
          max: 43200
        }),
        confirmedCues: validateStringArray(body.confirmedCues, "confirmedCues", { maxItems: 20, maxItemLen: 120 })
      });

      const now = new Date().toISOString();
      const updated = { ...stage, updatedAt: now };

      if (data.status && data.status !== stage.status) {
        const allowed = VALID_TRANSITIONS[stage.status] || [];
        if (!allowed.includes(data.status)) {
          throw new ConflictError(`Invalid stage transition from "${stage.status}" to "${data.status}"`);
        }
        updated.status = data.status;

        if (data.status === "in_progress" && !updated.startedAt) {
          updated.startedAt = now;
        }
        if (data.status === "completed") {
          updated.completedAt = now;
          if (data.actualDurationSec !== undefined) {
            updated.actualDurationSec = data.actualDurationSec;
          } else if (updated.startedAt) {
            updated.actualDurationSec = Math.max(
              1,
              Math.round((Date.parse(now) - Date.parse(updated.startedAt)) / 1000)
            );
          }
        }
      }

      if (data.heatLevel !== undefined) updated.heatLevel = data.heatLevel;
      if (data.notes !== undefined) updated.notes = data.notes;
      if (data.actualDurationSec !== undefined) updated.actualDurationSec = data.actualDurationSec;
      if (data.confirmedCues !== undefined) {
        updated.confirmedCues = [...new Set([...(stage.confirmedCues || []), ...data.confirmedCues])];
      }

      await store.putItem(updated);

      if (data.status === "completed" || data.status === "skipped") {
        const nextStage = allStages.find((s) => s.order > stage.order && s.status === "pending");
        if (nextStage && body.autoAdvance !== false) {
          const startedNext = { ...nextStage, status: "in_progress", startedAt: now, updatedAt: now };
          await store.putItem(startedNext);
          await store.putItem({
            ...session,
            activeStageIndex: nextStage.order - 1,
            updatedAt: now
          });
        }
      }

      const timingDeltaSec =
        updated.actualDurationSec !== null && updated.expectedDurationSec
          ? updated.actualDurationSec - updated.expectedDurationSec
          : null;

      return {
        ...stripDbKeys(updated, pkAttr, skAttr),
        timingDeltaSec
      };
    },

    async remove(sessionId, stageId, user) {
      const session = await sessionsModule.getOwnedSession(sessionId, user.userId);
      assertSessionMutable(session);
      const { stage } = await findStage(sessionId, stageId);
      if (stage.status !== "pending") {
        throw new ConflictError(`Cannot delete stage in "${stage.status}" state; only pending stages can be removed`);
      }
      await store.deleteItem(stage[pkAttr], stage[skAttr]);
      return { deleted: true, stageId, sessionId };
    }
  };
}
