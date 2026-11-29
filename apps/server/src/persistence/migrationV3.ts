import type { Database } from "bun:sqlite";
import {
  allocateEntityKey,
  ENTITY_KEY_COUNTERS_SQL,
  entityKeyPrefix,
  reserveEntityKey,
} from "./entityKeys.ts";
import { ensureColumn } from "./legacyDelegationMigration.ts";

interface LegacyDelegationRow {
  readonly id: string;
  readonly title: string;
  readonly child_thread_id: string;
  readonly project_id: string;
  readonly owner_name: string;
}

const seedCountersFromIssues = (db: Database): void => {
  const issues = db
    .query<{ readonly project_id: string; readonly key: string }, []>(
      "SELECT a.project_id, i.key FROM agent_issues i JOIN agents a ON a.id = i.agent_id",
    )
    .all();
  for (const issue of issues) reserveEntityKey(db, issue.project_id, issue.key);
};

const backfillDelegationKeys = (db: Database): void => {
  const rows = db
    .query<LegacyDelegationRow, []>(
      `SELECT d.id, d.title, d.child_thread_id, t.project_id, COALESCE(a.name, p.name) AS owner_name
       FROM agent_delegations d
       JOIN threads t ON t.id = d.child_thread_id
       JOIN projects p ON p.id = t.project_id
       LEFT JOIN agents a ON a.id = d.agent_id
       WHERE d.key = ''
       ORDER BY d.created_at ASC, d.id ASC`,
    )
    .all();
  const setKey = db.prepare("UPDATE agent_delegations SET key = ?, project_id = ? WHERE id = ?");
  const markWorker = db.prepare("UPDATE threads SET title = ?, worker_summary = ? WHERE id = ?");
  for (const row of rows) {
    const key = allocateEntityKey(db, row.project_id, entityKeyPrefix(row.owner_name));
    setKey.run(key, row.project_id, row.id);
    markWorker.run(key, row.title, row.child_thread_id);
  }
};

export const migrateToV3 = (db: Database): void => {
  db.run(ENTITY_KEY_COUNTERS_SQL);
  ensureColumn(db, "agent_delegations", "key", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "agent_delegations", "project_id", "TEXT");
  ensureColumn(db, "threads", "worker_summary", "TEXT");
  ensureColumn(db, "threads", "pending_settings_json", "TEXT");
  ensureColumn(db, "projects", "agent_removed", "INTEGER NOT NULL DEFAULT 0");
  seedCountersFromIssues(db);
  backfillDelegationKeys(db);
  db.run(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_delegations_project_key ON agent_delegations(project_id, key) WHERE key <> ''",
  );
};
