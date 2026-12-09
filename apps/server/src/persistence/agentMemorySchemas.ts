import type { Database } from "bun:sqlite";

export const MEMORY_FTS_SQL = `CREATE VIRTUAL TABLE IF NOT EXISTS agent_memories_fts USING fts5(
    id UNINDEXED,
    agent_id UNINDEXED,
    title,
    content,
    tokenize = 'porter unicode61'
  )`;

const INSERT_ACTIVE_MEMORY = `INSERT INTO agent_memories_fts (rowid, id, agent_id, title, content)
      SELECT new.rowid, new.id, new.agent_id, new.title, new.content WHERE new.superseded_at IS NULL;`;

const MEMORY_FTS_TRIGGERS_SQL = `
    CREATE TRIGGER IF NOT EXISTS trg_agent_memories_fts_ai
    AFTER INSERT ON agent_memories
    BEGIN
      ${INSERT_ACTIVE_MEMORY}
    END;

    CREATE TRIGGER IF NOT EXISTS trg_agent_memories_fts_au
    AFTER UPDATE OF agent_id, title, content, superseded_at ON agent_memories
    BEGIN
      DELETE FROM agent_memories_fts WHERE rowid = old.rowid;
      ${INSERT_ACTIVE_MEMORY}
    END;

    CREATE TRIGGER IF NOT EXISTS trg_agent_memories_fts_ad
    AFTER DELETE ON agent_memories
    BEGIN
      DELETE FROM agent_memories_fts WHERE rowid = old.rowid;
    END;
`;

const schemaSql = (db: Database, type: string, name: string): string | undefined =>
  db
    .query<{ readonly sql: string }, [string, string]>(
      "SELECT sql FROM sqlite_master WHERE type = ? AND name = ?",
    )
    .get(type, name)?.sql;

/**
 * Rebuilds an index made before stemming, so "deploying" finds a memory about "deploys",
 * or before its rowids matched agent_memories, so deletes are point lookups.
 */
const ensureMemorySearchIndex = (db: Database): void => {
  const stemmed = schemaSql(db, "table", "agent_memories_fts")?.includes("porter");
  const rowidAligned = schemaSql(db, "trigger", "trg_agent_memories_fts_ad") !== undefined;
  if (stemmed && rowidAligned) return;
  db.transaction(() => {
    db.run("DROP TABLE IF EXISTS agent_memories_fts");
    db.run(MEMORY_FTS_SQL);
    db.run(
      `INSERT INTO agent_memories_fts (rowid, id, agent_id, title, content)
       SELECT rowid, id, agent_id, title, content FROM agent_memories WHERE superseded_at IS NULL`,
    );
    db.run(MEMORY_FTS_TRIGGERS_SQL);
  })();
};

export const ensureAgentMemorySchemas = (db: Database): void => {
  ensureMemorySearchIndex(db);
  db.run(`
    CREATE TABLE IF NOT EXISTS agent_scratchpads (
      agent_id TEXT PRIMARY KEY NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      content TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `);
};
