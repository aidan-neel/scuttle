import { Database } from "bun:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  run_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  lease_owner TEXT,
  lease_token INTEGER,
  lease_expires_at INTEGER,
  last_error TEXT,
  dedupe_key TEXT UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_ready ON jobs (status, run_at);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
INSERT OR IGNORE INTO counters (name, value) VALUES ('fencing_token', 0);
CREATE TABLE IF NOT EXISTS cron_entries (
  name TEXT PRIMARY KEY,
  expression TEXT NOT NULL,
  template TEXT NOT NULL,
  anchor INTEGER NOT NULL
);
`;

/** Opens and migrates a queue database. Several connections may share one file. */
export const openQueueDb = (path: string): Database => {
  const db = new Database(path, { create: true });
  db.exec("PRAGMA busy_timeout = 10000");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
  return db;
};

/** BEGIN IMMEDIATE takes the write lock up front, so read-then-write steps cannot interleave. */
export const immediate = <T>(db: Database, body: () => T): T => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = body();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
};
