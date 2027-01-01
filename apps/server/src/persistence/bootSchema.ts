import type { Database } from "bun:sqlite";
import { scopeProjectPathsByEnvironment } from "./environmentSchemas.ts";

export const CURRENT_SCHEMA_VERSION = 29;

export const schemaIsCurrent = (db: Database): boolean => {
  if (!db.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='scuttle_meta'").get())
    return false;
  return (
    db
      .query(
        "SELECT 1 FROM scuttle_meta, pragma_schema_version WHERE key='schema_cookie' AND value=CAST(schema_version AS TEXT)",
      )
      .get() !== null
  );
};

export const finishMigration = (db: Database, version: number) => {
  scopeProjectPathsByEnvironment(db);
  db.transaction(() => {
    db.run(`
      CREATE INDEX IF NOT EXISTS idx_remote_outbox_due ON remote_outbox(next_attempt_at);
      CREATE INDEX IF NOT EXISTS idx_remote_requests_kind_created ON remote_requests(kind, created_at);
      CREATE INDEX IF NOT EXISTS idx_github_issue_sync_due ON github_issue_sync(enabled, next_attempt_at);
      CREATE INDEX IF NOT EXISTS idx_attachments_created ON attachments(created_at);
      CREATE INDEX IF NOT EXISTS idx_agent_delegations_environment_status ON agent_delegations(environment_id, status);
      PRAGMA user_version = ${version};
      INSERT OR REPLACE INTO scuttle_meta(key, value)
        SELECT 'schema_cookie', schema_version FROM pragma_schema_version;
    `);
  })();
};
