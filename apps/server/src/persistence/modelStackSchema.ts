import type { Database } from "bun:sqlite";

export const ensureModelStackSchema = (db: Database): void => {
  db.run(`
    DROP TABLE IF EXISTS model_stack_changes;
    DROP TABLE IF EXISTS agent_model_stack_seen;
    CREATE TABLE IF NOT EXISTS model_stack_edits (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      scope_kind TEXT NOT NULL,
      target_id TEXT,
      edit_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_model_stack_cursors (
      agent_id TEXT PRIMARY KEY NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      seen_seq INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS thread_model_stack_cursors (
      thread_id TEXT PRIMARY KEY NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      seen_seq INTEGER NOT NULL
    );
  `);
};
