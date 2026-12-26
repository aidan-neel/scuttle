import type { Database } from "bun:sqlite";
import { ensureColumn } from "./legacyDelegationMigration.ts";

export const ensureRemoteOrchestrationSchemas = (db: Database): void => {
  ensureColumn(db, "threads", "remote_thread_id", "TEXT");
  ensureColumn(db, "agents", "binding_version", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "threads", "binding_version", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "agent_delegations", "environment_id", "TEXT");
  ensureColumn(db, "agent_delegations", "environment_name", "TEXT");
  ensureColumn(db, "agent_delegations", "remote_delegation_id", "TEXT");
  ensureColumn(db, "agent_delegations", "remote_thread_id", "TEXT");
  db.run(`
    CREATE TABLE IF NOT EXISTS cloud_agents_cache (
      agent_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cloud_threads_cache (
      thread_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_threads_remote
    ON threads(environment_id, remote_thread_id) WHERE remote_thread_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_delegations_remote
    ON agent_delegations(environment_id, remote_delegation_id) WHERE environment_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS remote_delegation_mirror (
      delegation_id TEXT PRIMARY KEY REFERENCES agent_delegations(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,
      seat_index INTEGER NOT NULL,
      sync_json TEXT NOT NULL,
      approvals_json TEXT NOT NULL DEFAULT '[]',
      thread_json TEXT,
      last_synced_at TEXT
    );
    CREATE TABLE IF NOT EXISTS remote_requests (
      request_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK(kind IN ('delegate','handoff')),
      environment_id TEXT NOT NULL,
      source_thread_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS remote_outbox (
      id TEXT PRIMARY KEY,
      environment_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('cancel','handoff-complete','handoff-abort')),
      remote_id TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL,
      last_error TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(environment_id, kind, remote_id)
    );
    CREATE TABLE IF NOT EXISTS inbound_parents (
      thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
      origin_environment_id TEXT NOT NULL,
      origin_thread_id TEXT NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      caller_provider_kind TEXT NOT NULL,
      origin_depth INTEGER NOT NULL,
      last_seen_at TEXT NOT NULL,
      UNIQUE(origin_environment_id, origin_thread_id, project_id)
    );
    CREATE TABLE IF NOT EXISTS inbound_requests (
      origin_environment_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('delegate','handoff')),
      state TEXT NOT NULL CHECK(state IN ('running','done','failed')),
      result_json TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY(origin_environment_id, request_id)
    );
    CREATE TABLE IF NOT EXISTS inbound_delegations (
      delegation_id TEXT PRIMARY KEY REFERENCES agent_delegations(id) ON DELETE CASCADE,
      origin_environment_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      seat_index INTEGER NOT NULL,
      UNIQUE(origin_environment_id, request_id, seat_index)
    );
    CREATE TRIGGER IF NOT EXISTS agent_delegations_remote_orphan AFTER DELETE ON agent_delegations
    WHEN OLD.environment_id IS NOT NULL AND OLD.remote_delegation_id IS NOT NULL
     AND OLD.status IN ('queued','running','waiting_parent')
    BEGIN
      INSERT OR IGNORE INTO remote_outbox(id, environment_id, kind, remote_id, next_attempt_at, created_at)
      VALUES (lower(hex(randomblob(16))), OLD.environment_id, 'cancel', OLD.remote_delegation_id,
              strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    END;
  `);
  ensureColumn(db, "remote_outbox", "payload_json", "TEXT");
  ensureColumn(db, "inbound_requests", "payload_json", "TEXT");
  ensureColumn(db, "inbound_parents", "handoff_id", "TEXT");
  ensureColumn(db, "inbound_parents", "link_environment_id", "TEXT");
  db.run(`
    CREATE TABLE IF NOT EXISTS lead_handoffs (
      handoff_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      environment_id TEXT NOT NULL,
      phase TEXT NOT NULL CHECK(phase IN ('staging','completing','releasing','superseding')),
      payload_json TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL,
      last_error TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lead_handoffs_thread ON lead_handoffs(thread_id);
    -- A schedule outlives its thread, but one that moved away with its agent must not start here.
    CREATE TRIGGER IF NOT EXISTS moved_thread_schedules BEFORE DELETE ON threads
    WHEN OLD.environment_id IS NOT NULL AND OLD.remote_thread_id IS NOT NULL
    BEGIN
      DELETE FROM scheduled_tasks WHERE thread_id = OLD.id;
    END;
  `);
};

/** Peers no longer speak the protocol these deliveries were written for. */
export const dropRetiredHandoffDeliveries = (db: Database): void => {
  db.run("DELETE FROM remote_outbox WHERE kind != 'cancel'");
  db.run("DELETE FROM remote_requests WHERE kind = 'handoff'");
};
