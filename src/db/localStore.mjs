import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

function clone(obj) {
  return structuredClone(obj);
}

function loadNodeSqlite() {
  try {
    return require("node:sqlite");
  } catch {
    return null;
  }
}

function resolveSqlitePath(filePath) {
  if (/\.(sqlite|sqlite3|db)$/i.test(filePath)) return filePath;
  if (/\.json$/i.test(filePath)) return filePath.replace(/\.json$/i, ".sqlite");
  return `${filePath}.sqlite`;
}

function nextLexicalPrefix(prefix) {
  if (!prefix) return null;
  const lastCode = prefix.charCodeAt(prefix.length - 1);
  if (lastCode >= 0xffff) return null;
  return prefix.slice(0, -1) + String.fromCharCode(lastCode + 1);
}

function createMemoryStore({ pkAttr, skAttr }) {
  const table = new Map();
  const compositeKey = (pk, sk) => `${pk}\u0000${sk}`;

  return {
    backend: "local",
    storageEngine: "memory",

    async getItem(pk, sk) {
      const item = table.get(compositeKey(pk, sk));
      return item ? clone(item) : null;
    },

    async putItem(item, { ifNotExists = false } = {}) {
      const pk = item[pkAttr];
      const sk = item[skAttr];
      if (!pk || !sk) {
        throw new Error(`Item must include ${pkAttr} and ${skAttr}`);
      }
      const key = compositeKey(pk, sk);
      if (ifNotExists && table.has(key)) {
        const err = new Error("ConditionalCheckFailedException");
        err.code = "ConditionalCheckFailedException";
        throw err;
      }
      table.set(key, clone(item));
      return clone(item);
    },

    async deleteItem(pk, sk) {
      return table.delete(compositeKey(pk, sk));
    },

    async queryByPk(pk, { skPrefix = "", limit = 1000, scanForward = true } = {}) {
      const results = [];
      for (const item of table.values()) {
        if (item[pkAttr] !== pk) continue;
        if (skPrefix && !String(item[skAttr]).startsWith(skPrefix)) continue;
        results.push(clone(item));
      }
      results.sort((a, b) => {
        const cmp = String(a[skAttr]) < String(b[skAttr]) ? -1 : String(a[skAttr]) > String(b[skAttr]) ? 1 : 0;
        return scanForward ? cmp : -cmp;
      });
      return results.slice(0, limit);
    },

    async scanByEntityType(entityType, { limit = 1000 } = {}) {
      const results = [];
      for (const item of table.values()) {
        if (item.entityType === entityType) {
          results.push(clone(item));
          if (results.length >= limit) break;
        }
      }
      return results;
    },

    async clear() {
      table.clear();
    },

    close() {}
  };
}

// Multi-process safe SQLite store (WAL mode + busy_timeout) using Node's built-in node:sqlite.
// Automatically performs a one-time non-destructive migration from an existing legacy .json file.
function createSqliteStore({ filePath, pkAttr, skAttr, sqliteMod }) {
  const sqlitePath = resolveSqlitePath(filePath);
  const legacyJsonPath = sqlitePath !== filePath ? filePath : null;
  fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });

  const db = new sqliteMod.DatabaseSync(sqlitePath, { timeout: 5000 });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS items (
      pk TEXT NOT NULL,
      sk TEXT NOT NULL,
      entity_type TEXT,
      payload TEXT NOT NULL,
      PRIMARY KEY (pk, sk)
    );
    CREATE INDEX IF NOT EXISTS idx_items_entity_type ON items (entity_type);
  `);

  // One-time safe migration from legacy JSON file (preserves the original JSON file untouched).
  if (legacyJsonPath && fs.existsSync(legacyJsonPath)) {
    const countRow = db.prepare("SELECT COUNT(*) AS c FROM items").get();
    if (Number(countRow?.c || 0) === 0) {
      try {
        const raw = fs.readFileSync(legacyJsonPath, "utf8");
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const insertIgnore = db.prepare(
            "INSERT OR IGNORE INTO items (pk, sk, entity_type, payload) VALUES (?, ?, ?, ?)"
          );
          db.exec("BEGIN IMMEDIATE");
          try {
            const recheck = db.prepare("SELECT COUNT(*) AS c FROM items").get();
            if (Number(recheck?.c || 0) === 0) {
              for (const item of parsed) {
                if (item && item[pkAttr] && item[skAttr]) {
                  insertIgnore.run(
                    String(item[pkAttr]),
                    String(item[skAttr]),
                    item.entityType ? String(item.entityType) : null,
                    JSON.stringify(item)
                  );
                }
              }
            }
            db.exec("COMMIT");
          } catch (err) {
            try { db.exec("ROLLBACK"); } catch { /* ignore */ }
            throw err;
          }
        }
      } catch {
        // Ignore unreadable legacy JSON and continue with clean SQLite table.
      }
    }
  }

  const stmtGet = db.prepare("SELECT payload FROM items WHERE pk = ? AND sk = ?");
  const stmtInsertStrict = db.prepare(
    "INSERT INTO items (pk, sk, entity_type, payload) VALUES (?, ?, ?, ?)"
  );
  const stmtUpsert = db.prepare(
    "INSERT OR REPLACE INTO items (pk, sk, entity_type, payload) VALUES (?, ?, ?, ?)"
  );
  const stmtDelete = db.prepare("DELETE FROM items WHERE pk = ? AND sk = ?");
  const stmtQueryAllAsc = db.prepare("SELECT payload FROM items WHERE pk = ? ORDER BY sk ASC LIMIT ?");
  const stmtQueryAllDesc = db.prepare("SELECT payload FROM items WHERE pk = ? ORDER BY sk DESC LIMIT ?");
  const stmtQueryRangeAsc = db.prepare(
    "SELECT payload FROM items WHERE pk = ? AND sk >= ? AND sk < ? ORDER BY sk ASC LIMIT ?"
  );
  const stmtQueryRangeDesc = db.prepare(
    "SELECT payload FROM items WHERE pk = ? AND sk >= ? AND sk < ? ORDER BY sk DESC LIMIT ?"
  );
  const stmtQuerySubstrAsc = db.prepare(
    "SELECT payload FROM items WHERE pk = ? AND substr(sk, 1, ?) = ? ORDER BY sk ASC LIMIT ?"
  );
  const stmtQuerySubstrDesc = db.prepare(
    "SELECT payload FROM items WHERE pk = ? AND substr(sk, 1, ?) = ? ORDER BY sk DESC LIMIT ?"
  );
  const stmtScanEntity = db.prepare("SELECT payload FROM items WHERE entity_type = ? LIMIT ?");

  return {
    backend: "local",
    storageEngine: "sqlite",
    filePath: sqlitePath,

    async getItem(pk, sk) {
      const row = stmtGet.get(String(pk), String(sk));
      return row ? JSON.parse(row.payload) : null;
    },

    async putItem(item, { ifNotExists = false } = {}) {
      const pk = item[pkAttr];
      const sk = item[skAttr];
      if (!pk || !sk) {
        throw new Error(`Item must include ${pkAttr} and ${skAttr}`);
      }
      const copy = clone(item);
      const serialized = JSON.stringify(copy);
      const entityType = copy.entityType ? String(copy.entityType) : null;

      if (ifNotExists) {
        try {
          stmtInsertStrict.run(String(pk), String(sk), entityType, serialized);
        } catch (err) {
          if (/UNIQUE constraint failed|PRIMARY KEY constraint failed|constraint failed/i.test(String(err.message))) {
            const conflict = new Error("ConditionalCheckFailedException");
            conflict.code = "ConditionalCheckFailedException";
            throw conflict;
          }
          throw err;
        }
      } else {
        stmtUpsert.run(String(pk), String(sk), entityType, serialized);
      }
      return copy;
    },

    async deleteItem(pk, sk) {
      const res = stmtDelete.run(String(pk), String(sk));
      return Number(res.changes || 0) > 0;
    },

    async queryByPk(pk, { skPrefix = "", limit = 1000, scanForward = true } = {}) {
      const lim = Math.max(1, Number(limit) || 1000);
      let rows;
      if (!skPrefix) {
        rows = (scanForward ? stmtQueryAllAsc : stmtQueryAllDesc).all(String(pk), lim);
      } else {
        const upper = nextLexicalPrefix(String(skPrefix));
        if (upper) {
          rows = (scanForward ? stmtQueryRangeAsc : stmtQueryRangeDesc).all(String(pk), String(skPrefix), upper, lim);
        } else {
          rows = (scanForward ? stmtQuerySubstrAsc : stmtQuerySubstrDesc).all(
            String(pk),
            String(skPrefix).length,
            String(skPrefix),
            lim
          );
        }
      }
      return rows.map((r) => JSON.parse(r.payload));
    },

    async scanByEntityType(entityType, { limit = 1000 } = {}) {
      const lim = Math.max(1, Number(limit) || 1000);
      const rows = stmtScanEntity.all(String(entityType), lim);
      return rows.map((r) => JSON.parse(r.payload));
    },

    async clear() {
      db.exec("DELETE FROM items");
    },

    close() {
      try { db.close(); } catch { /* ignore */ }
    }
  };
}

// Fallback for older Node 20 environments without node:sqlite:
// Uses an exclusive lockfile and reloads from disk on every read/write so separate processes do not overwrite each other.
function createLockedJsonStore({ filePath, pkAttr, skAttr }) {
  const lockPath = `${filePath}.lock`;
  const compositeKey = (pk, sk) => `${pk}\u0000${sk}`;

  function readTableFromDisk() {
    const map = new Map();
    if (!fs.existsSync(filePath)) return map;
    try {
      const items = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (Array.isArray(items)) {
        for (const item of items) {
          if (item && item[pkAttr] && item[skAttr]) {
            map.set(compositeKey(item[pkAttr], item[skAttr]), item);
          }
        }
      }
    } catch {
      // Ignore corrupt file
    }
    return map;
  }

  function writeTableToDisk(map) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...map.values()], null, 2), "utf8");
    fs.renameSync(tmp, filePath);
  }

  async function withFileLock(fn) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const deadline = Date.now() + 5000;
    let fd = null;
    while (fd === null) {
      try {
        fd = fs.openSync(lockPath, "wx");
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > 15000) fs.unlinkSync(lockPath);
        } catch { /* ignore */ }
        if (Date.now() > deadline) {
          throw new Error(`Timed out waiting for localStore lock on ${filePath}`);
        }
        await new Promise((r) => setTimeout(r, 15));
      }
    }
    try {
      return await fn();
    } finally {
      try { fs.closeSync(fd); } catch { /* ignore */ }
      try { fs.unlinkSync(lockPath); } catch { /* ignore */ }
    }
  }

  return {
    backend: "local",
    storageEngine: "locked_json",
    filePath,

    async getItem(pk, sk) {
      const map = readTableFromDisk();
      const item = map.get(compositeKey(pk, sk));
      return item ? clone(item) : null;
    },

    async putItem(item, { ifNotExists = false } = {}) {
      const pk = item[pkAttr];
      const sk = item[skAttr];
      if (!pk || !sk) throw new Error(`Item must include ${pkAttr} and ${skAttr}`);
      return withFileLock(() => {
        const map = readTableFromDisk();
        const key = compositeKey(pk, sk);
        if (ifNotExists && map.has(key)) {
          const err = new Error("ConditionalCheckFailedException");
          err.code = "ConditionalCheckFailedException";
          throw err;
        }
        map.set(key, clone(item));
        writeTableToDisk(map);
        return clone(item);
      });
    },

    async deleteItem(pk, sk) {
      return withFileLock(() => {
        const map = readTableFromDisk();
        const deleted = map.delete(compositeKey(pk, sk));
        if (deleted) writeTableToDisk(map);
        return deleted;
      });
    },

    async queryByPk(pk, { skPrefix = "", limit = 1000, scanForward = true } = {}) {
      const map = readTableFromDisk();
      const results = [];
      for (const item of map.values()) {
        if (item[pkAttr] !== pk) continue;
        if (skPrefix && !String(item[skAttr]).startsWith(skPrefix)) continue;
        results.push(clone(item));
      }
      results.sort((a, b) => {
        const cmp = String(a[skAttr]) < String(b[skAttr]) ? -1 : String(a[skAttr]) > String(b[skAttr]) ? 1 : 0;
        return scanForward ? cmp : -cmp;
      });
      return results.slice(0, limit);
    },

    async scanByEntityType(entityType, { limit = 1000 } = {}) {
      const map = readTableFromDisk();
      const results = [];
      for (const item of map.values()) {
        if (item.entityType === entityType) {
          results.push(clone(item));
          if (results.length >= limit) break;
        }
      }
      return results;
    },

    async clear() {
      return withFileLock(() => {
        writeTableToDisk(new Map());
      });
    },

    close() {}
  };
}

// Single-table pk/sk store mirroring DynamoDB AndaazSeData access patterns for zero-cost local dev & tests.
export function createLocalStore({ filePath = null, pkAttr = "pk", skAttr = "sk" } = {}) {
  if (!filePath) {
    return createMemoryStore({ pkAttr, skAttr });
  }
  const sqliteMod = loadNodeSqlite();
  if (sqliteMod?.DatabaseSync) {
    return createSqliteStore({ filePath, pkAttr, skAttr, sqliteMod });
  }
  return createLockedJsonStore({ filePath, pkAttr, skAttr });
}
