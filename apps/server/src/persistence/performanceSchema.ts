import type { Database } from "bun:sqlite";
import { ensureColumn } from "./legacyDelegationMigration.ts";

export const ensurePerformanceSchema = (db: Database): void => {
  db.run(`
    CREATE TABLE IF NOT EXISTS scuttle_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_performance_runs (
      id TEXT PRIMARY KEY NOT NULL,
      provider_id TEXT NOT NULL,
      model TEXT NOT NULL,
      effort TEXT,
      thread_id TEXT,
      turn_id TEXT,
      delegation_id TEXT,
      duration_ms REAL NOT NULL DEFAULT 0,
      first_token_ms REAL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      tokens_per_second REAL NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      category TEXT,
      score REAL,
      outcome TEXT,
      rework TEXT,
      notes TEXT,
      rated_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_model_perf_model_category_created
    ON model_performance_runs(model, category, created_at);
    CREATE INDEX IF NOT EXISTS idx_model_perf_turn_id ON model_performance_runs(turn_id);
    CREATE INDEX IF NOT EXISTS idx_model_perf_delegation_id ON model_performance_runs(delegation_id);
    CREATE INDEX IF NOT EXISTS idx_model_perf_thread_id ON model_performance_runs(thread_id);
  `);
  ensureColumn(db, "model_performance_runs", "cache_read_known", "INTEGER");
  ensureColumn(db, "model_performance_runs", "cache_write_tokens", "INTEGER NOT NULL DEFAULT 0");
};
