import type { Database } from "bun:sqlite";

export const ensureColumn = (
  db: Database,
  table: string,
  column: string,
  definition: string,
): boolean => {
  const columns = db.query<{ readonly name: string }, []>(`PRAGMA table_info(${table})`).all();
  if (!columns.some((col) => col.name === column)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    return true;
  }
  return false;
};

export const columnIsNotNull = (db: Database, table: string, column: string): boolean =>
  db
    .query<{ readonly name: string; readonly notnull: number }, []>(`PRAGMA table_info(${table})`)
    .all()
    .some((col) => col.name === column && col.notnull === 1);

const DELEGATION_COLS =
  "id, agent_id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, bounce_count, max_bounces, issue_id, pr_url, result_summary, parent_notified_at, created_at, completed_at";
const QUESTION_COLS =
  "id, delegation_id, agent_id, child_thread_id, parent_thread_id, parent_turn_id, kind, question, attempted, context, status, answer, error, bounce_number, created_at, answered_at";

export const rebuildDelegationTablesInTx = (
  db: Database,
  migrateDelegations: boolean,
  migrateQuestions: boolean,
): void => {
  if (migrateDelegations) {
    db.run(`
      CREATE TABLE agent_delegations_next (id TEXT PRIMARY KEY NOT NULL, agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE, parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, role TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, brief TEXT NOT NULL, model_selection_json TEXT NOT NULL, status TEXT NOT NULL, bounce_count INTEGER NOT NULL DEFAULT 0, max_bounces INTEGER NOT NULL DEFAULT 3, issue_id TEXT REFERENCES agent_issues(id) ON DELETE SET NULL, pr_url TEXT, result_summary TEXT, parent_notified_at TEXT, created_at TEXT NOT NULL, completed_at TEXT);
      INSERT INTO agent_delegations_next (${DELEGATION_COLS}) SELECT id, agent_id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, COALESCE(bounce_count, 0), COALESCE(max_bounces, 3), issue_id, pr_url, result_summary, parent_notified_at, created_at, completed_at FROM agent_delegations;
      DROP TABLE agent_delegations;
      ALTER TABLE agent_delegations_next RENAME TO agent_delegations;
      CREATE INDEX IF NOT EXISTS idx_agent_delegations_agent_id ON agent_delegations(agent_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_delegations_child_thread_id ON agent_delegations(child_thread_id);
      CREATE INDEX IF NOT EXISTS idx_agent_delegations_parent_thread_id ON agent_delegations(parent_thread_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_delegations_active ON agent_delegations(agent_id, status) WHERE status IN ('running', 'waiting_parent');
    `);
  }
  if (migrateQuestions) {
    db.run(`
      CREATE TABLE agent_delegation_questions_next (id TEXT PRIMARY KEY NOT NULL, delegation_id TEXT NOT NULL REFERENCES agent_delegations(id) ON DELETE CASCADE, agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE, child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, parent_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL, kind TEXT NOT NULL DEFAULT 'other', question TEXT NOT NULL, attempted TEXT, context TEXT, status TEXT NOT NULL, answer TEXT, error TEXT, bounce_number INTEGER NOT NULL, created_at TEXT NOT NULL, answered_at TEXT);
      INSERT INTO agent_delegation_questions_next (${QUESTION_COLS}) SELECT ${QUESTION_COLS} FROM agent_delegation_questions;
      DROP TABLE agent_delegation_questions;
      ALTER TABLE agent_delegation_questions_next RENAME TO agent_delegation_questions;
      CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_delegation_id ON agent_delegation_questions(delegation_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_agent_status ON agent_delegation_questions(agent_id, status, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_parent_thread ON agent_delegation_questions(parent_thread_id, status, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_pending ON agent_delegation_questions(delegation_id) WHERE status = 'pending';
    `);
  }
};

export const migrateLegacyDelegationTables = (db: Database): void => {
  const migrateDelegations = columnIsNotNull(db, "agent_delegations", "agent_id");
  const migrateQuestions = columnIsNotNull(db, "agent_delegation_questions", "agent_id");
  if (!migrateDelegations && !migrateQuestions) return;
  const fkEnabled =
    db.query<{ readonly foreign_keys: number }, []>("PRAGMA foreign_keys").get()?.foreign_keys ===
    1;
  if (fkEnabled) db.run("PRAGMA foreign_keys = OFF;");
  try {
    db.transaction(() => {
      rebuildDelegationTablesInTx(db, migrateDelegations, migrateQuestions);
    })();
  } finally {
    if (fkEnabled) db.run("PRAGMA foreign_keys = ON;");
  }
};

export const migrateV0ColumnsAndBackfill = (
  db: Database,
  migrateDelegations: boolean,
  migrateQuestions: boolean,
): void => {
  ensureColumn(db, "provider_configs", "home_path", "TEXT");
  ensureColumn(db, "provider_configs", "shadow_home_path", "TEXT");
  ensureColumn(db, "provider_configs", "env_json", "TEXT");
  ensureColumn(db, "provider_configs", "acp_registry_json", "TEXT");

  ensureColumn(db, "threads", "session_epoch", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "threads", "active_summary", "TEXT");
  ensureColumn(db, "threads", "last_context_hash", "TEXT");
  ensureColumn(db, "threads", "last_usage_json", "TEXT");
  ensureColumn(db, "threads", "compact_at_tokens", "INTEGER");

  ensureColumn(db, "turns", "origin", "TEXT NOT NULL DEFAULT 'user'");
  ensureColumn(db, "turns", "cost_usd", "REAL NOT NULL DEFAULT 0");
  ensureColumn(db, "turns", "session_epoch", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "turns", "usage_json", "TEXT");
  ensureColumn(db, "turns", "attachments_json", "TEXT");

  ensureColumn(db, "approvals", "questions_json", "TEXT");
  ensureColumn(db, "approvals", "answers_json", "TEXT");
  ensureColumn(db, "approvals", "dismissed", "INTEGER NOT NULL DEFAULT 0");

  ensureColumn(db, "agents", "pinned", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "agents", "identicon_style", "TEXT");
  db.run(`
    UPDATE agents
    SET purpose = ''
    WHERE purpose LIKE 'Persistent Captain for %Maintains project memory, triages issues, and delegates focused tasks and PRs.%';
  `);

  ensureColumn(db, "agent_memories", "last_accessed_at", "TEXT");
  ensureColumn(db, "agent_memories", "hit_count", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "agent_memories", "supersedes_id", "TEXT");
  ensureColumn(db, "agent_memories", "superseded_at", "TEXT");

  ensureColumn(db, "agent_issues", "priority", "TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn(db, "agent_issues", "assignee_kind", "TEXT NOT NULL DEFAULT 'unassigned'");
  ensureColumn(db, "agent_issues", "assignee_agent_id", "TEXT");
  ensureColumn(db, "agent_issues", "created_by", "TEXT NOT NULL DEFAULT 'user'");
  ensureColumn(db, "agent_issues", "due_date", "TEXT");
  ensureColumn(db, "agent_issues", "related_issue_id", "TEXT");
  ensureColumn(db, "agent_issues", "agent_notified_at", "TEXT");

  if (ensureColumn(db, "agent_delegations", "parent_notified_at", "TEXT")) {
    db.run(`
      UPDATE agent_delegations
      SET parent_notified_at = COALESCE(completed_at, created_at)
      WHERE status NOT IN ('running', 'waiting_parent') AND parent_notified_at IS NULL;
    `);
  }
  ensureColumn(db, "agent_delegations", "bounce_count", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "agent_delegations", "max_bounces", "INTEGER NOT NULL DEFAULT 3");

  rebuildDelegationTablesInTx(db, migrateDelegations, migrateQuestions);
};
