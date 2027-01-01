import type { Database } from "bun:sqlite";

export const ensureVerificationSchemas = (db: Database) => {
  db.run(`
    CREATE TABLE IF NOT EXISTS review_proofs (
      review_id TEXT PRIMARY KEY NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
      bundle_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS review_dismissals (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      pattern_key TEXT NOT NULL,
      pattern_json TEXT NOT NULL,
      PRIMARY KEY(project_id, pattern_key)
    );
    CREATE TABLE IF NOT EXISTS quota_handoffs (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      handoff_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_quota_handoffs_thread ON quota_handoffs(thread_id, created_at DESC);
  `);
};
