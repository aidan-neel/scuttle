import { ensureAgentStackSchema } from "./agentStackSchema.ts";
import { ensureModelStackSchema } from "./modelStackSchema.ts";
import type { Database } from "bun:sqlite";
import { ensureAgentMemorySchemas } from "./agentMemorySchemas.ts";
import { ensureEnvironmentSchemas } from "./environmentSchemas.ts";
import { ensureGithubSyncSchemas } from "./githubSyncSchemas.ts";
import { ensureColumn } from "./legacyDelegationMigration.ts";
import { ensureTurnSearchIndex } from "./turnSearchIndex.ts";

// A v0 database rebuilds this table, so these columns are added after the rebuild.
export const ensureDelegationColumns = (
  db: Database,
  existingIndexes?: ReadonlySet<string>,
): void => {
  ensureColumn(db, "agent_delegations", "interrupted_at", "TEXT");
  ensureColumn(db, "agent_delegations", "batch_id", "TEXT");
  ensureColumn(db, "agent_delegations", "dispatch_json", "TEXT");
  ensureColumn(db, "agent_delegations", "queue_reason", "TEXT");
  ensureColumn(db, "agent_delegations", "worktree_start_json", "TEXT");
  ensureColumn(db, "agent_delegations", "held_turn_id", "TEXT");
  ensureColumn(db, "agent_delegations", "model_fallback_json", "TEXT");
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_worker_queue ON agent_delegations(status) WHERE status='queued'",
  );
  const activeIndex = db
    .query<{ readonly sql: string | null }, []>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_agent_delegations_active'",
    )
    .get();
  if (activeIndex?.sql && !activeIndex.sql.includes("'queued'"))
    db.run(`DROP INDEX idx_agent_delegations_active;
      CREATE INDEX idx_agent_delegations_active ON agent_delegations(agent_id, status) WHERE status IN ('queued', 'running', 'waiting_parent');`);
  if (existingIndexes?.has("idx_agent_delegations_batch") === true) return;
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_agent_delegations_batch ON agent_delegations(batch_id) WHERE batch_id IS NOT NULL",
  );
};

// Before v5, interrupted-turn estimates were added to cost_session_usd; the per-model totals hold the last reported value.
export const repairCostSessionBaselines = (db: Database): void => {
  db.run(`
    UPDATE threads SET cost_session_usd = (
      SELECT TOTAL(json_extract(value, '$.costUsd')) FROM json_each(threads.cost_session_models)
    )
    WHERE json_valid(cost_session_models)
  `);
};

/**
 * Before v20 one built-in agent carried `is_default`. It keeps everything and becomes an ordinary
 * orchestrator. The column stays, so an older build can still open the database after a rollback.
 */
export const convertDefaultAgent = (db: Database, version: number): void => {
  const hasFlag = db
    .query("SELECT 1 FROM pragma_table_info('agents') WHERE name = 'is_default'")
    .get();
  if (hasFlag === null) return;

  if (version < 15) db.run("UPDATE agents SET pinned = 1 WHERE is_default = 1");
  db.run("UPDATE agents SET kind = 'orchestrator' WHERE is_default = 1");
};

export const ensurePlatformSchemas = (db: Database): void => {
  ensureColumn(db, "provider_configs", "auth_method", "TEXT");
  ensureColumn(db, "projects", "worktree_setup_script", "TEXT");
  ensureColumn(db, "projects", "thread_code", "TEXT");
  ensureColumn(db, "projects", "agent_removed", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "projects", "is_scratch", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "threads", "cost_session_id", "TEXT");
  ensureColumn(db, "threads", "cost_session_usd", "REAL");
  ensureColumn(db, "threads", "cost_session_models", "TEXT");
  ensureColumn(db, "turns", "cost_detail_json", "TEXT");
  ensureColumn(db, "turns", "final_report", "TEXT");
  ensureColumn(db, "agent_issues", "attachments_json", "TEXT");
  ensureColumn(db, "agent_issues", "is_tracking", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "agents", "kind", "TEXT NOT NULL DEFAULT 'lead'");
  ensureColumn(db, "agents", "use_global_context", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "turns", "assistant_attachments_json", "TEXT");
  ensureColumn(db, "queued_turns", "origin", "TEXT");
  ensureColumn(db, "turns", "prompt_chips_json", "TEXT");
  ensureColumn(db, "queued_turns", "prompt_chips_json", "TEXT");
  ensureColumn(db, "approvals", "resolved_at", "TEXT");
  ensureColumn(db, "approvals", "assistant_message_offset", "INTEGER");
  // 1 while a question that outlives its turn is open, or answered with the answers not yet sent.
  ensureColumn(db, "approvals", "follow_up_owed", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "approvals", "policy_json", "TEXT");
  ensureColumn(db, "approvals", "budget_json", "TEXT");
  ensureEnvironmentSchemas(db);
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_approvals_policy ON approvals(created_at) WHERE policy_json IS NOT NULL;
    CREATE TABLE IF NOT EXISTS scuttle_worktrees (
      path TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS worktree_slots (
      path TEXT PRIMARY KEY NOT NULL,
      slot INTEGER NOT NULL UNIQUE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      root_path TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_worktree_slots_project ON worktree_slots(project_id);
    CREATE TABLE IF NOT EXISTS project_worktree_hooks (
      project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      hooks_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dev_servers (
      id TEXT PRIMARY KEY NOT NULL,
      spec_json TEXT NOT NULL,
      owners_json TEXT NOT NULL,
      last_port INTEGER
    );
    CREATE TABLE IF NOT EXISTS crew_findings (
      id INTEGER PRIMARY KEY,
      crew_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      author_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      author_kind TEXT,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(crew_thread_id, content)
    );
    CREATE INDEX IF NOT EXISTS idx_crew_findings_author ON crew_findings(author_thread_id);
    CREATE TABLE IF NOT EXISTS thread_context_items (
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      item_key TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      session_id TEXT NOT NULL,
      PRIMARY KEY (thread_id, item_key)
    );
    CREATE TABLE IF NOT EXISTS owed_wakeups (
      thread_id TEXT PRIMARY KEY NOT NULL REFERENCES threads(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS awaited_final_wakeups (
      thread_id TEXT PRIMARY KEY NOT NULL REFERENCES threads(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS owed_restart_resumes (
      thread_id TEXT PRIMARY KEY NOT NULL REFERENCES threads(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS provider_processes (
      pid INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      thread_id TEXT NOT NULL,
      server_pid INTEGER NOT NULL,
      server_started_at INTEGER NOT NULL,
      PRIMARY KEY (pid, started_at)
    );
    CREATE TABLE IF NOT EXISTS pr_watches (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      forge TEXT NOT NULL DEFAULT 'github',
      repo TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      until_mode TEXT NOT NULL DEFAULT 'checks',
      status TEXT NOT NULL DEFAULT 'watching',
      last_head_sha TEXT,
      last_snapshot_json TEXT,
      last_wake_reason TEXT,
      last_error TEXT,
      last_checked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(thread_id, repo, pr_number)
    );
    CREATE INDEX IF NOT EXISTS idx_pr_watches_status ON pr_watches(status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pr_watches_thread ON pr_watches(thread_id);

    CREATE TABLE IF NOT EXISTS pr_thread_links (
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      forge TEXT NOT NULL DEFAULT 'github',
      repo TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, repo, pr_number)
    );

    CREATE TABLE IF NOT EXISTS scheduled_tasks (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      cron_expression TEXT,
      run_at TEXT,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      enabled INTEGER NOT NULL DEFAULT 1,
      exact_timing INTEGER NOT NULL DEFAULT 0,
      max_iterations INTEGER,
      run_count INTEGER NOT NULL DEFAULT 0,
      next_run_at TEXT,
      last_run_at TEXT,
      last_status TEXT,
      last_error TEXT,
      runtime TEXT NOT NULL DEFAULT 'local',
      branch TEXT,
      model_selection_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_enabled_next
    ON scheduled_tasks(enabled, next_run_at ASC);

    CREATE TABLE IF NOT EXISTS scheduled_task_runs (
      id TEXT PRIMARY KEY NOT NULL,
      task_id TEXT NOT NULL REFERENCES scheduled_tasks(id) ON DELETE CASCADE,
      thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
      turn_id TEXT,
      status TEXT NOT NULL,
      error TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_scheduled_task_runs_task
    ON scheduled_task_runs(task_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS scheduled_task_webhooks (
      task_id TEXT PRIMARY KEY NOT NULL REFERENCES scheduled_tasks(id) ON DELETE CASCADE,
      hook_id TEXT NOT NULL UNIQUE,
      secret TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_delivery_at TEXT
    );

    CREATE TABLE IF NOT EXISTS design_files (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_design_files_updated ON design_files(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_design_files_thread ON design_files(thread_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS design_pages (
      id TEXT PRIMARY KEY NOT NULL,
      file_id TEXT NOT NULL REFERENCES design_files(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_design_pages_file ON design_pages(file_id, order_index ASC);

    CREATE TABLE IF NOT EXISTS design_tokens (
      file_id TEXT NOT NULL REFERENCES design_files(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      value TEXT NOT NULL,
      token_group TEXT,
      PRIMARY KEY (file_id, name)
    );

    CREATE TABLE IF NOT EXISTS design_artboards (
      id TEXT PRIMARY KEY NOT NULL,
      file_id TEXT NOT NULL REFERENCES design_files(id) ON DELETE CASCADE,
      page_id TEXT NOT NULL REFERENCES design_pages(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      x REAL NOT NULL DEFAULT 0,
      y REAL NOT NULL DEFAULT 0,
      width REAL NOT NULL DEFAULT 1440,
      height REAL NOT NULL DEFAULT 900,
      fit_content INTEGER NOT NULL DEFAULT 0,
      background TEXT NOT NULL DEFAULT '#ffffff',
      html TEXT NOT NULL DEFAULT '',
      css TEXT NOT NULL DEFAULT '',
      working INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_design_artboards_page
    ON design_artboards(page_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS design_comments (
      id TEXT PRIMARY KEY NOT NULL,
      file_id TEXT NOT NULL REFERENCES design_files(id) ON DELETE CASCADE,
      artboard_id TEXT NOT NULL REFERENCES design_artboards(id) ON DELETE CASCADE,
      node_id TEXT,
      x REAL NOT NULL,
      y REAL NOT NULL,
      body TEXT NOT NULL,
      resolved_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_design_comments_file
    ON design_comments(file_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS external_mcp_servers (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      transport TEXT NOT NULL,
      command TEXT,
      args_json TEXT NOT NULL DEFAULT '[]',
      env_json TEXT NOT NULL DEFAULT '{}',
      url TEXT,
      headers_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_external_mcp_name_scope
    ON external_mcp_servers(name, COALESCE(project_id, ''));
    CREATE INDEX IF NOT EXISTS idx_external_mcp_project
    ON external_mcp_servers(project_id, name ASC);
  `);
  ensureColumn(db, "scuttle_worktrees", "created_branch", "TEXT");
  ensureColumn(db, "scuttle_worktrees", "start_sha", "TEXT");
  ensureColumn(db, "scheduled_task_runs", "turn_id", "TEXT");
  ensureColumn(db, "scheduled_tasks", "automation_json", "TEXT");
  ensureColumn(db, "scheduled_task_runs", "triage_json", "TEXT");
  ensureColumn(db, "scheduled_task_runs", "cost_usd", "REAL");
  ensureTurnSearchIndex(db);
  ensureGithubSyncSchemas(db);
  ensureAgentMemorySchemas(db);
  ensureModelStackSchema(db);
  ensureAgentStackSchema(db);
};
