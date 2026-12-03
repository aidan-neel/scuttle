import type { Database } from "bun:sqlite";

export const MEMORY_FTS_SQL = `CREATE VIRTUAL TABLE IF NOT EXISTS agent_memories_fts USING fts5(
    id UNINDEXED,
    agent_id UNINDEXED,
    title,
    content,
    tokenize = 'porter unicode61'
  )`;

/** Rebuilds an index made before stemming, so "deploying" finds a memory about "deploys". */
const ensureStemmedMemoryIndex = (db: Database): void => {
  const sql = db
    .query<{ readonly sql: string }, []>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'agent_memories_fts'",
    )
    .get()?.sql;
  if (sql?.includes("porter")) return;
  db.transaction(() => {
    db.run("DROP TABLE IF EXISTS agent_memories_fts");
    db.run(MEMORY_FTS_SQL);
    db.run(
      `INSERT INTO agent_memories_fts (id, agent_id, title, content)
       SELECT id, agent_id, title, content FROM agent_memories WHERE superseded_at IS NULL`,
    );
  })();
};

export const ensureAgentMemorySchemas = (db: Database): void => {
  ensureStemmedMemoryIndex(db);
  db.run(`
    CREATE TABLE IF NOT EXISTS agent_scratchpads (
      agent_id TEXT PRIMARY KEY NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      content TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `);
};
