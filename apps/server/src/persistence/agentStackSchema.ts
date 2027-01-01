import type { Database } from "bun:sqlite";

export const ensureAgentStackSchema = (db: Database): void => {
  db.run(`
    CREATE TABLE IF NOT EXISTS model_instructions (
      provider TEXT PRIMARY KEY NOT NULL,
      content TEXT,
      enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS external_skills (
      id TEXT PRIMARY KEY NOT NULL,
      repo_url TEXT NOT NULL,
      branch TEXT NOT NULL,
      checkout_path TEXT NOT NULL,
      activation TEXT NOT NULL,
      auto_update INTEGER NOT NULL,
      check_interval_hours INTEGER NOT NULL,
      pinned_commit TEXT,
      commit_sha TEXT NOT NULL,
      available_commit TEXT,
      last_checked_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL
    );
  `);
};
