import type { Database } from "bun:sqlite";
import {
  columnIsNotNull,
  ensureColumn,
  migrateV0ColumnsAndBackfill,
} from "./legacyDelegationMigration.ts";
import { MEMORY_FTS_SQL } from "./agentMemorySchemas.ts";
import { ensureCaptainSchemas, migrateAgentsToCaptains } from "./captainSchemas.ts";
import { CURRENT_SCHEMA_VERSION, finishMigration, schemaIsCurrent } from "./bootSchema.ts";
import { ensurePerformanceSchema } from "./performanceSchema.ts";
import {
  convertDefaultAgent,
  ensureDelegationColumns,
  ensurePlatformSchemas,
  repairCostSessionBaselines,
} from "./platformSchemas.ts";
import { ensureReviewSchemas, hasReviewSchema } from "./reviewSchemas.ts";
import {
  dropRetiredHandoffDeliveries,
  ensureRemoteOrchestrationSchemas,
} from "./remoteOrchestrationSchemas.ts";
import {
  ensureThreadFeatureSchemas,
  ensureThreadTriageSchemas,
  markSpawnedThreads,
} from "./threadSchemas.ts";
import { ensureVerificationSchemas } from "./verificationSchemas.ts";

// Bump CURRENT_SCHEMA_VERSION and add a versioned migration step for future schema changes.
// 25: approval policy and budget. 26: worktree slots and hooks. 27: proofs, dismissals and quota handoffs. 28: model instructions and external skills.
// 29: captain facets, crew, folders, asks, goals, swarms and work splits. 30: captain status. 31: cache telemetry and steering messages. 32: agent message routing.

const removeRegistryProviders = (db: Database) => {
  db.run("DELETE FROM provider_configs WHERE kind = 'acp-registry'");
  const columns = db.query<{ name: string }, []>("PRAGMA table_info(provider_configs)").all();

  if (columns.some((column) => column.name === "acp_registry_json")) {
    db.run("ALTER TABLE provider_configs DROP COLUMN acp_registry_json");
  }
};

const SCHEMA_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS scuttle_meta (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    is_git_repo INTEGER NOT NULL DEFAULT 0,
    default_branch TEXT NOT NULL DEFAULT 'main',
    last_message TEXT,
    last_activity_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS provider_configs (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    binary_path TEXT NOT NULL DEFAULT '',
    launch_args TEXT NOT NULL DEFAULT '',
    default_model TEXT,
    default_effort TEXT,
    home_path TEXT,
    shadow_home_path TEXT,
    env_json TEXT,
    auth_method TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    project_name TEXT NOT NULL,
    title TEXT NOT NULL,
    runtime TEXT NOT NULL,
    branch TEXT NOT NULL,
    worktree_path TEXT,
    cwd TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    provider_kind TEXT NOT NULL,
    model TEXT NOT NULL,
    effort TEXT,
    runtime_mode TEXT NOT NULL DEFAULT 'full-access',
    interaction_mode TEXT NOT NULL DEFAULT 'default',
    status_json TEXT NOT NULL,
    settled_at TEXT,
    provider_session_id TEXT,
    session_epoch INTEGER NOT NULL DEFAULT 0,
    active_summary TEXT,
    last_context_hash TEXT,
    last_usage_json TEXT,
    compact_at_tokens INTEGER,
    active_runtime TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS turns (
    id TEXT PRIMARY KEY NOT NULL,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    origin TEXT NOT NULL DEFAULT 'user',
    session_epoch INTEGER NOT NULL DEFAULT 0,
    user_message TEXT NOT NULL,
    assistant_message TEXT NOT NULL DEFAULT '',
    thinking_text TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    duration_ms INTEGER,
    cost_usd REAL NOT NULL DEFAULT 0,
    usage_json TEXT,
    error TEXT,
    model_selection_json TEXT NOT NULL,
    attachments_json TEXT
  );

  CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    ext TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY NOT NULL,
    turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    active_label TEXT NOT NULL,
    detail TEXT,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    duration_ms INTEGER
  );

  CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY NOT NULL,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    command TEXT,
    options_json TEXT NOT NULL,
    questions_json TEXT,
    status TEXT NOT NULL,
    selected_option_id TEXT,
    answers_json TEXT,
    dismissed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS git_forge_accounts (
    forge TEXT PRIMARY KEY NOT NULL,
    host TEXT NOT NULL,
    auth_source TEXT NOT NULL,
    token TEXT NOT NULL,
    username TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    identicon_style TEXT,
    purpose TEXT NOT NULL DEFAULT '',
    primary_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    runtime TEXT NOT NULL DEFAULT 'local',
    model_selection_json TEXT NOT NULL,
    model_stack_json TEXT NOT NULL DEFAULT '{}',
    instructions_md TEXT NOT NULL DEFAULT '',
    check_in_interval_minutes INTEGER,
    last_check_in_at TEXT,
    last_summary TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    needs_attention INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_memories (
    id TEXT PRIMARY KEY NOT NULL,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'user',
    last_accessed_at TEXT,
    hit_count INTEGER NOT NULL DEFAULT 0,
    supersedes_id TEXT,
    superseded_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  ${MEMORY_FTS_SQL};

  CREATE TABLE IF NOT EXISTS agent_issues (
    id TEXT PRIMARY KEY NOT NULL,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'backlog',
    priority TEXT NOT NULL DEFAULT 'normal',
    assignee_kind TEXT NOT NULL DEFAULT 'unassigned',
    assignee_agent_id TEXT,
    created_by TEXT NOT NULL DEFAULT 'user',
    labels_json TEXT NOT NULL DEFAULT '[]',
    due_date TEXT,
    attachments_json TEXT,
    related_issue_id TEXT,
    external_url TEXT,
    assigned_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
    pr_number INTEGER,
    pr_url TEXT,
    agent_notified_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(agent_id, key)
  );

  CREATE TABLE IF NOT EXISTS agent_issue_activities (
    id TEXT PRIMARY KEY NOT NULL,
    issue_id TEXT NOT NULL REFERENCES agent_issues(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    actor_kind TEXT NOT NULL DEFAULT 'user',
    actor_agent_id TEXT,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_delegations (
    id TEXT PRIMARY KEY NOT NULL,
    agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
    parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    key TEXT,
    role TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    brief TEXT NOT NULL,
    model_selection_json TEXT NOT NULL,
    status TEXT NOT NULL,
    bounce_count INTEGER NOT NULL DEFAULT 0,
    max_bounces INTEGER NOT NULL DEFAULT 3,
    issue_id TEXT REFERENCES agent_issues(id) ON DELETE SET NULL,
    pr_url TEXT,
    result_summary TEXT,
    parent_notified_at TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS agent_delegation_questions (
    id TEXT PRIMARY KEY NOT NULL,
    delegation_id TEXT NOT NULL REFERENCES agent_delegations(id) ON DELETE CASCADE,
    agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
    child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    parent_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'other',
    question TEXT NOT NULL,
    attempted TEXT,
    context TEXT,
    status TEXT NOT NULL,
    answer TEXT,
    error TEXT,
    bounce_number INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    answered_at TEXT
  );

  CREATE TABLE IF NOT EXISTS agent_checkins (
    id TEXT PRIMARY KEY NOT NULL,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    summary TEXT NOT NULL,
    active_delegations INTEGER NOT NULL DEFAULT 0,
    open_prs INTEGER NOT NULL DEFAULT 0,
    open_issues INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS model_tier_configs (
    scope_key TEXT PRIMARY KEY NOT NULL,
    scope_kind TEXT NOT NULL,
    target_id TEXT,
    config_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS usage_source_files (
    source_key TEXT PRIMARY KEY NOT NULL,
    provider_kind TEXT NOT NULL,
    session_id TEXT NOT NULL,
    mtime_ms INTEGER NOT NULL,
    size_bytes INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS usage_buckets (
    source_key TEXT NOT NULL REFERENCES usage_source_files(source_key) ON DELETE CASCADE,
    provider_kind TEXT NOT NULL,
    model TEXT NOT NULL,
    bucket_hour TEXT NOT NULL,
    session_id TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (source_key, model, bucket_hour)
  );
`;

const SCHEMA_INDEXES_SQL = `
  CREATE INDEX IF NOT EXISTS idx_threads_project_id ON threads(project_id);
  CREATE INDEX IF NOT EXISTS idx_threads_updated_at ON threads(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_threads_non_idle ON threads(id) WHERE status_json != '{"kind":"idle"}';
  CREATE INDEX IF NOT EXISTS idx_turns_thread_id ON turns(thread_id, seq);
  CREATE INDEX IF NOT EXISTS idx_turns_thread_cost ON turns(thread_id, cost_usd);
  CREATE INDEX IF NOT EXISTS idx_turns_started_at ON turns(started_at);
  CREATE INDEX IF NOT EXISTS idx_turns_running ON turns(thread_id) WHERE status = 'running';
  CREATE INDEX IF NOT EXISTS idx_activities_turn_id ON activities(turn_id, seq);
  CREATE INDEX IF NOT EXISTS idx_activities_thread_seq ON activities(thread_id, seq);
  CREATE INDEX IF NOT EXISTS idx_activities_running ON activities(id) WHERE status = 'running';
  CREATE INDEX IF NOT EXISTS idx_approvals_turn_id ON approvals(turn_id);
  CREATE INDEX IF NOT EXISTS idx_approvals_thread_created ON approvals(thread_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_approvals_pending ON approvals(id) WHERE status = 'pending';
  CREATE INDEX IF NOT EXISTS idx_agents_project_id ON agents(project_id);
  CREATE INDEX IF NOT EXISTS idx_agent_memories_agent_id ON agent_memories(agent_id, pinned DESC, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_issues_agent_id ON agent_issues(agent_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_issue_activities_issue_id ON agent_issue_activities(issue_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_agent_issue_activities_agent_created ON agent_issue_activities(agent_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_issue_activities_comments ON agent_issue_activities(issue_id) WHERE kind = 'comment';
  CREATE INDEX IF NOT EXISTS idx_agent_delegations_agent_id ON agent_delegations(agent_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_delegations_child_thread_id ON agent_delegations(child_thread_id);
  CREATE INDEX IF NOT EXISTS idx_agent_delegations_child_created ON agent_delegations(child_thread_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_delegations_parent_thread_id ON agent_delegations(parent_thread_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_delegations_active ON agent_delegations(agent_id, status) WHERE status IN ('queued', 'running', 'waiting_parent');
  CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_delegation_id ON agent_delegation_questions(delegation_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_agent_status ON agent_delegation_questions(agent_id, status, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_parent_thread ON agent_delegation_questions(parent_thread_id, status, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_parent_turn ON agent_delegation_questions(parent_thread_id, parent_turn_id);
  CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_pending ON agent_delegation_questions(delegation_id) WHERE status = 'pending';
  CREATE INDEX IF NOT EXISTS idx_agent_checkins_agent_id ON agent_checkins(agent_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_usage_source_files_provider ON usage_source_files(provider_kind, session_id);
  CREATE INDEX IF NOT EXISTS idx_usage_buckets_hour ON usage_buckets(bucket_hour, provider_kind);
`;

const ensureAgentPrimaryThreadUnique = (db: Database): void => {
  db.run("DROP INDEX IF EXISTS idx_agents_primary_thread_id;");
  db.run(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_primary_thread_unique ON agents(primary_thread_id);",
  );
};

// Keeps thread cost aggregation an index-only scan on databases created before the index existed.
const ensureTurnCostIndex = (db: Database): void => {
  db.run("CREATE INDEX IF NOT EXISTS idx_turns_thread_cost ON turns(thread_id, cost_usd);");
};

const ensureDelegationCorrelationIndexes = (db: Database): void => {
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_agent_delegations_child_created ON agent_delegations(child_thread_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_parent_turn ON agent_delegation_questions(parent_thread_id, parent_turn_id);
  `);
};

const ensureV3Columns = (db: Database): void => {
  ensureColumn(db, "agent_delegations", "key", "TEXT");
  ensureColumn(db, "threads", "active_runtime", "TEXT");
  ensureDelegationColumns(db);
};

const ensureTurnRouting = (db: Database) => {
  ensureColumn(db, "turns", "routing_json", "TEXT");
  ensureColumn(db, "queued_turns", "routing_json", "TEXT");
};

export const applyScuttleMigrations = (db: Database): boolean => {
  const version =
    db.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
  if (version > CURRENT_SCHEMA_VERSION) return false;
  if (version === CURRENT_SCHEMA_VERSION && schemaIsCurrent(db) && hasReviewSchema(db))
    return false;

  if (version >= 1) {
    db.transaction(() => {
      if (version < 3) {
        db.run(
          `CREATE INDEX IF NOT EXISTS idx_threads_non_idle ON threads(id) WHERE status_json != '{"kind":"idle"}';`,
        );
        ensureV3Columns(db);
      }
      ensurePerformanceSchema(db);
      ensureColumn(db, "turns", "steering_json", "TEXT");
      ensurePlatformSchemas(db);
      ensureReviewSchemas(db);
      ensureVerificationSchemas(db);
      ensureDelegationColumns(db);
      ensureRemoteOrchestrationSchemas(db);
      ensureThreadTriageSchemas(db);
      if (version < 5) repairCostSessionBaselines(db);
      if (version < 6) ensureAgentPrimaryThreadUnique(db);
      if (version < 7) ensureThreadFeatureSchemas(db);
      if (version < 8) removeRegistryProviders(db);
      if (version < 20) convertDefaultAgent(db, version);
      if (version < 21) dropRetiredHandoffDeliveries(db);
      if (version < 23) markSpawnedThreads(db);
      ensureTurnCostIndex(db);
      ensureDelegationCorrelationIndexes(db);
      ensureCaptainSchemas(db);
      if (version < 29) migrateAgentsToCaptains(db);
      if (version < 32) ensureTurnRouting(db);
    })();
    finishMigration(db, CURRENT_SCHEMA_VERSION);
    return version < CURRENT_SCHEMA_VERSION;
  }

  // Check any non-sqlite user table so partial legacy test schemas also run v0 column backfills.
  const wasExisting =
    db
      .query<{ readonly present: number }, []>(
        "SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' LIMIT 1",
      )
      .get() !== null;

  const migrateDelegations = wasExisting && columnIsNotNull(db, "agent_delegations", "agent_id");
  const migrateQuestions =
    wasExisting && columnIsNotNull(db, "agent_delegation_questions", "agent_id");
  const needFkOff = migrateDelegations || migrateQuestions;
  const fkEnabled =
    needFkOff &&
    db.query<{ readonly foreign_keys: number }, []>("PRAGMA foreign_keys").get()?.foreign_keys ===
      1;
  if (fkEnabled) db.run("PRAGMA foreign_keys = OFF;");
  try {
    db.transaction(() => {
      db.run(SCHEMA_TABLES_SQL);
      ensureThreadFeatureSchemas(db);
      ensurePerformanceSchema(db);
      ensureColumn(db, "turns", "steering_json", "TEXT");
      ensurePlatformSchemas(db);
      ensureReviewSchemas(db);
      ensureVerificationSchemas(db);
      if (wasExisting) {
        migrateV0ColumnsAndBackfill(db, migrateDelegations, migrateQuestions);
        removeRegistryProviders(db);
      }
      ensureV3Columns(db);
      ensureRemoteOrchestrationSchemas(db);
      ensureThreadTriageSchemas(db);
      if (wasExisting) markSpawnedThreads(db);
      db.run(SCHEMA_INDEXES_SQL);
      ensureAgentPrimaryThreadUnique(db);
      ensureTurnCostIndex(db);
      ensureDelegationCorrelationIndexes(db);
      ensureCaptainSchemas(db);
      if (wasExisting) migrateAgentsToCaptains(db);
      ensureTurnRouting(db);
    })();
  } finally {
    if (fkEnabled) db.run("PRAGMA foreign_keys = ON;");
  }
  finishMigration(db, CURRENT_SCHEMA_VERSION);
  return true;
};
