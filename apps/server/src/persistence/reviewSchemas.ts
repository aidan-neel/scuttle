import type { Database } from "bun:sqlite";

export const hasReviewSchema = (db: Database) =>
  db.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='reviews'").get() !== null;

export const ensureReviewSchemas = (db: Database) => {
  db.run(`
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      diff_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_reviews_project_created ON reviews(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reviews_created ON reviews(created_at DESC);
    CREATE TABLE IF NOT EXISTS review_findings (
      id TEXT PRIMARY KEY NOT NULL,
      review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
      finding_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_review_findings_review ON review_findings(review_id);
    CREATE TABLE IF NOT EXISTS review_messages (
      id TEXT PRIMARY KEY NOT NULL,
      review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
      message_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_review_messages_review ON review_messages(review_id);
    CREATE TABLE IF NOT EXISTS review_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      settings_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auto_review_seen (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      event_key TEXT NOT NULL,
      PRIMARY KEY(project_id, event_key)
    );
  `);
};
