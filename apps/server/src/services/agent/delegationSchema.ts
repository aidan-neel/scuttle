import type { Database } from "bun:sqlite";
import { ACTIVE_DELEGATION_STATUSES } from "@scuttle/contracts";
import {
  ensureColumn,
  migrateLegacyDelegationTables,
} from "../../persistence/legacyDelegationMigration.ts";

const sqlList = (values: ReadonlyArray<string>) => `(${values.map((v) => `'${v}'`).join(", ")})`;

/** Workers the parent still waits on, including queued ones that have not resumed yet. */
export const ACTIVE_STATUS_SQL = sqlList(ACTIVE_DELEGATION_STATUSES);

/** Workers that hold one of the limited worker slots. */
export const SLOT_STATUS_SQL = sqlList(["running", "waiting_parent"]);

const migratedDatabases = new WeakSet<Database>();

export const ensureDelegationSchema = (db: Database): void => {
  if (migratedDatabases.has(db)) return;
  const version =
    db.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
  if (version >= 1) {
    migratedDatabases.add(db);
    return;
  }
  migrateLegacyDelegationTables(db);
  ensureColumn(db, "agent_delegations", "key", "TEXT");
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_agent_delegations_parent_thread_id ON agent_delegations(parent_thread_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_parent_thread ON agent_delegation_questions(parent_thread_id, status, created_at ASC);
  `);
  migratedDatabases.add(db);
};
