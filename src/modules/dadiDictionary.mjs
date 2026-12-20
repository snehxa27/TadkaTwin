import crypto from "node:crypto";
import { DADI_SEED_TERMS } from "../data/dadiSeed.mjs";
import { stripDbKeys } from "../db/index.mjs";
import { ConflictError, ForbiddenError, NotFoundError } from "../lib/errors.mjs";
import { assertValid, validateString, validateStringArray, parsePagination } from "../lib/validate.mjs";

const CATEGORIES = ["measurement", "technique", "sensory_cue", "heat_control", "flavor_balance"];

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

export function createDadiDictionaryModule({ store, config }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  async function loadAllTerms(user = null) {
    const customRaw = await store.queryByPk("DADI#TERM", { skPrefix: "TERM#", limit: 500 });
    const custom = customRaw
      .filter((t) => t.visibility !== "private" || (user && t.createdBy === user.userId))
      .map((t) => stripDbKeys(t, pkAttr, skAttr));

    const seeded = DADI_SEED_TERMS.map((t) => ({ ...t, source: "curated", visibility: "public" }));
    return [...seeded, ...custom];
  }

  return {
    async list(user = null, query = {}) {
      const { limit, offset } = parsePagination(query, { defaultLimit: 50, maxLimit: 100 });
      const terms = await loadAllTerms(user);
      const q = query.q ? String(query.q).toLowerCase().trim() : "";
      const category = query.category ? String(query.category).toLowerCase().trim() : "";
      const region = query.region ? String(query.region).toLowerCase().trim() : "";

      const filtered = terms.filter((t) => {
        if (category && t.category !== category) return false;
        if (region && !(t.region || "").toLowerCase().includes(region)) return false;
        if (q) {
          const haystack = [
            t.term,
            t.hindiScript || "",
            ...(t.aliases || []),
            t.meaning || "",
            t.dadiTip || ""
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      });

      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        limit,
        offset,
        categories: CATEGORIES
      };
    },

    async lookup(queryStr, user = null) {
      const { q } = assertValid({
        q: validateString(queryStr, "q", { required: true, min: 1, max: 120 })
      });
      const needle = q.toLowerCase();
      const terms = await loadAllTerms(user);

      const scored = terms
        .map((t) => {
          let score = 0;
          if (t.term.toLowerCase() === needle) score = 100;
          else if ((t.aliases || []).some((a) => a.toLowerCase() === needle)) score = 95;
          else if (t.term.toLowerCase().includes(needle)) score = 80;
          else if ((t.aliases || []).some((a) => a.toLowerCase().includes(needle))) score = 75;
          else if (needle.includes(t.term.toLowerCase())) score = 70;
          else if ((t.meaning || "").toLowerCase().includes(needle)) score = 50;
          else if ((t.sensoryIndicators || []).some((s) => s.toLowerCase().includes(needle))) score = 45;
          return { term: t, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);

      return {
        query: q,
        bestMatch: scored[0]?.term || null,
        matches: scored.slice(0, 5).map((x) => ({ ...x.term, matchScore: x.score }))
      };
    },

    async getById(termId, user = null) {
      const terms = await loadAllTerms(user);
      const found = terms.find((t) => t.termId === termId);
      if (!found) throw new NotFoundError("Dadi Dictionary term not found");
      return found;
    },

    async create(user, body) {
      const data = assertValid({
        term: validateString(body.term, "term", { required: true, min: 2, max: 100 }),
        hindiScript: validateString(body.hindiScript, "hindiScript", { max: 100 }),
        aliases: validateStringArray(body.aliases ?? [], "aliases", { maxItems: 15, maxItemLen: 60 }),
        category: validateString(body.category, "category", { required: true, enumValues: CATEGORIES }),
        region: validateString(body.region ?? "Family Kitchen", "region", { max: 80 }),
        meaning: validateString(body.meaning, "meaning", { required: true, min: 5, max: 1000 }),
        approxMetric: validateString(body.approxMetric, "approxMetric", { max: 200 }),
        sensoryIndicators: validateStringArray(body.sensoryIndicators ?? [], "sensoryIndicators", {
          maxItems: 15,
          maxItemLen: 120
        }),
        exampleUsage: validateString(body.exampleUsage, "exampleUsage", { max: 300 }),
        dadiTip: validateString(body.dadiTip, "dadiTip", { max: 400 }),
        visibility: validateString(body.visibility ?? "public", "visibility", { enumValues: ["public", "private"] })
      });

      const slug = slugify(data.term);
      const termId = `dadi_custom_${slug}_${crypto.randomUUID().slice(0, 6)}`;
      const now = new Date().toISOString();

      // Prevent duplicate term names within same user/global curated list
      const all = await loadAllTerms(user);
      if (all.some((t) => t.term.toLowerCase() === data.term.toLowerCase())) {
        throw new ConflictError(`Term "${data.term}" already exists in Dadi Dictionary`);
      }

      const item = {
        [pkAttr]: "DADI#TERM",
        [skAttr]: `TERM#${termId}`,
        entityType: "DADI_TERM",
        termId,
        ...data,
        approxMetric: data.approxMetric || "Varies by household",
        exampleUsage: data.exampleUsage || null,
        dadiTip: data.dadiTip || null,
        source: "community",
        createdBy: user.userId,
        authorName: user.name,
        createdAt: now,
        updatedAt: now
      };
      await store.putItem(item);
      return stripDbKeys(item, pkAttr, skAttr);
    },

    async remove(termId, user) {
      if (DADI_SEED_TERMS.some((t) => t.termId === termId)) {
        throw new ForbiddenError("Built-in curated Dadi Dictionary terms cannot be deleted");
      }
      const existing = await store.getItem("DADI#TERM", `TERM#${termId}`);
      if (!existing) throw new NotFoundError("Custom Dadi Dictionary term not found");
      if (existing.createdBy !== user.userId) {
        throw new ForbiddenError("Only the creator can delete this custom term");
      }
      await store.deleteItem("DADI#TERM", `TERM#${termId}`);
      return { deleted: true, termId };
    }
  };
}
