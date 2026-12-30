import type { Database } from "bun:sqlite";
import { ensureColumn } from "./legacyDelegationMigration.ts";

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
  ensureColumn(db, "thread_checkpoints", "files_json", "TEXT");
};

export const ensureThreadTriageSchemas = (db: Database): void => {
  ensureColumn(db, "threads", "pinned_at", "TEXT");
  ensureColumn(db, "threads", "snoozed_until", "TEXT");
  ensureColumn(db, "threads", "snooze_wake_message", "TEXT");
  ensureColumn(db, "threads", "archived_at", "TEXT");
  ensureColumn(db, "threads", "unread_at", "TEXT");
  ensureColumn(db, "threads", "spawned", "INTEGER NOT NULL DEFAULT 0");
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_threads_snoozed_until
    ON threads(snoozed_until) WHERE snoozed_until IS NOT NULL;
    CREATE TABLE IF NOT EXISTS thread_cleanups (
      thread_id TEXT PRIMARY KEY NOT NULL,
      project_path TEXT,
      cwd TEXT NOT NULL,
      worktree_path TEXT
    );
    CREATE TABLE IF NOT EXISTS mcp_client_requests (
      tool TEXT NOT NULL,
      client_request_id TEXT NOT NULL,
      caller_thread_id TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (tool, caller_thread_id, client_request_id)
    );
    CREATE TABLE IF NOT EXISTS turn_output_requests (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      turn_id TEXT,
      output_schema_json TEXT NOT NULL,
      output_json TEXT,
      created_at TEXT NOT NULL,
      submitted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_turn_output_requests_thread
    ON turn_output_requests(thread_id, created_at ASC);
  `);
};

/** Workers, and the stand-ins for parents on other machines. A moved lead's own thread is neither. */
export const markSpawnedThreads = (db: Database): void => {
  db.run(`
    UPDATE threads SET spawned = 1
    WHERE (id IN (SELECT child_thread_id FROM agent_delegations)
        OR id IN (SELECT thread_id FROM inbound_parents WHERE handoff_id IS NULL))
      AND id NOT IN (SELECT primary_thread_id FROM agents)
  `);
};
