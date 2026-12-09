import type { Database } from "bun:sqlite";

export const ensureModelStackSchema = (db: Database): void => {
  db.run(`
    CREATE TABLE IF NOT EXISTS model_stack_changes (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      scope_kind TEXT NOT NULL,
      target_id TEXT,
      lines_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_model_stack_seen (
      agent_id TEXT PRIMARY KEY NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      seen_seq INTEGER NOT NULL
    );
  `);
};
