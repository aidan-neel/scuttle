import type { Database } from "bun:sqlite";

export const ensureThreadFeatureSchemas = (db: Database): void => {
  db.run(`
    CREATE TABLE IF NOT EXISTS thread_checkpoints (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
      ordinal INTEGER NOT NULL,
      ref TEXT NOT NULL,
      commit_oid TEXT NOT NULL,
      files_changed INTEGER NOT NULL DEFAULT 0,
      insertions INTEGER NOT NULL DEFAULT 0,
      deletions INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(thread_id, ordinal)
    );
    CREATE INDEX IF NOT EXISTS idx_thread_checkpoints_thread_ordinal
    ON thread_checkpoints(thread_id, ordinal ASC);
    CREATE TABLE IF NOT EXISTS queued_turns (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      attachments_json TEXT,
      model_selection_json TEXT,
      runtime_mode TEXT,
      interaction_mode TEXT,
      position INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_queued_turns_thread_pos
    ON queued_turns(thread_id, status, position ASC);
    CREATE TABLE IF NOT EXISTS thread_visualizations (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      turn_id TEXT REFERENCES turns(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      spec_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_thread_visualizations_thread
    ON thread_visualizations(thread_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_thread_visualizations_turn
    ON thread_visualizations(turn_id);
  `);
};
