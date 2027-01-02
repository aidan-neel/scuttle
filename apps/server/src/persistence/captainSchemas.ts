import type { Database } from "bun:sqlite";
import { resolveBotAvatar } from "@scuttle/shared/botAvatar";
import { ensureColumn } from "./legacyDelegationMigration.ts";

export const ensureCaptainSchemas = (db: Database) => {
  db.run(`
    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      color TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      collapsed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS thread_captains (
      thread_id TEXT PRIMARY KEY NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      avatar_json TEXT NOT NULL,
      description TEXT,
      alias TEXT,
      visibility TEXT NOT NULL DEFAULT 'private',
      drive_path TEXT NOT NULL,
      limits_json TEXT NOT NULL DEFAULT '{"maxBudgetUsd":null,"maxTurns":null,"maxConcurrentCrew":4,"allowedModels":[]}',
      default_model_stack_json TEXT NOT NULL DEFAULT '{}',
      check_in_interval_minutes INTEGER,
      pinned INTEGER NOT NULL DEFAULT 0,
      legacy_agent_id TEXT UNIQUE REFERENCES agents(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS thread_asks (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      source_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
      crew_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      summary_bullets_json TEXT NOT NULL DEFAULT '[]',
      recommended_option_id TEXT,
      recommendation_reason TEXT,
      options_json TEXT NOT NULL DEFAULT '[]',
      allow_free_text INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'pending',
      selected_option_id TEXT,
      free_text_answer TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_thread_asks_status ON thread_asks(thread_id, status, created_at);
    CREATE TABLE IF NOT EXISTS thread_message_versions (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(turn_id, version)
    );
    CREATE TABLE IF NOT EXISTS captain_quiet_runs (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      summary TEXT NOT NULL,
      event_count INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_quiet_runs_thread ON captain_quiet_runs(thread_id, created_at);
    CREATE TABLE IF NOT EXISTS captain_goals (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL,
      metric_name TEXT,
      unit TEXT,
      direction TEXT,
      target_value REAL,
      current_value REAL,
      criteria_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(thread_id, key)
    );
    CREATE TABLE IF NOT EXISTS captain_goal_points (
      id TEXT PRIMARY KEY NOT NULL,
      goal_id TEXT NOT NULL REFERENCES captain_goals(id) ON DELETE CASCADE,
      value REAL NOT NULL,
      label TEXT,
      commit_sha TEXT,
      thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
      recorded_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_goal_points_goal ON captain_goal_points(goal_id, recorded_at);
    CREATE TABLE IF NOT EXISTS captain_swarms (
      id TEXT PRIMARY KEY NOT NULL,
      captain_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      goal_id TEXT REFERENCES captain_goals(id) ON DELETE SET NULL,
      pattern TEXT NOT NULL,
      title TEXT NOT NULL,
      brief TEXT NOT NULL,
      planned_workers INTEGER NOT NULL,
      max_budget_usd REAL,
      max_turns_per_worker INTEGER,
      models_json TEXT NOT NULL DEFAULT '[]',
      proposal_ask_id TEXT REFERENCES thread_asks(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'proposed',
      crew_thread_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_swarms_captain ON captain_swarms(captain_thread_id, status);
    CREATE TABLE IF NOT EXISTS subagent_runs (
      id TEXT PRIMARY KEY NOT NULL,
      root_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      depth INTEGER NOT NULL CHECK(depth BETWEEN 1 AND 8),
      dotted_path TEXT NOT NULL,
      mode TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT,
      UNIQUE(root_thread_id, dotted_path)
    );
    CREATE INDEX IF NOT EXISTS idx_subagent_parent ON subagent_runs(parent_thread_id, status);
    CREATE TABLE IF NOT EXISTS hunk_verdicts (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      file_path TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      verdict TEXT NOT NULL,
      comment TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(thread_id, file_path, content_hash)
    );
  `);
  ensureColumn(
    db,
    "threads",
    "captain_thread_id",
    "TEXT REFERENCES threads(id) ON DELETE SET NULL",
  );
  ensureColumn(db, "threads", "folder_id", "TEXT REFERENCES folders(id) ON DELETE SET NULL");
  ensureColumn(db, "threads", "pinned", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "threads", "tags_json", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "threads", "split_kind", "TEXT");
  ensureColumn(db, "threads", "parent_thread_id", "TEXT REFERENCES threads(id) ON DELETE SET NULL");
  ensureColumn(db, "threads", "keep_awake", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "thread_captains", "status", "TEXT");
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_threads_captain ON threads(captain_thread_id);
    CREATE INDEX IF NOT EXISTS idx_threads_folder ON threads(folder_id);
    CREATE INDEX IF NOT EXISTS idx_threads_parent ON threads(parent_thread_id);
  `);
};

export const agentCaptainInsert = `
    INSERT INTO thread_captains (
      thread_id, name, avatar_json, description, drive_path, default_model_stack_json,
      check_in_interval_minutes, pinned, legacy_agent_id, created_at, updated_at
    )
    SELECT primary_thread_id, name, ?, substr(purpose, 1, 140), 'captains/' || primary_thread_id, model_stack_json,
           check_in_interval_minutes, pinned, id, created_at, updated_at
    FROM agents WHERE id = ?`;

export const migrateAgentsToCaptains = (db: Database) => {
  const agents = db
    .query<{ id: string; identicon_style: string | null }, []>(
      "SELECT a.id, a.identicon_style FROM agents a JOIN threads t ON t.id = a.primary_thread_id",
    )
    .all();
  const insert = db.query(`${agentCaptainInsert} ON CONFLICT(thread_id) DO NOTHING`);
  for (const agent of agents) {
    const avatar = { kind: "preset", ...resolveBotAvatar(agent.identicon_style, agent.id) };
    insert.run(JSON.stringify(avatar), agent.id);
  }
  db.run(`
    UPDATE threads SET captain_thread_id = (
      SELECT c.thread_id FROM agent_delegations d
      JOIN thread_captains c ON c.legacy_agent_id = d.agent_id
      WHERE d.child_thread_id = threads.id
      ORDER BY d.created_at DESC, d.rowid DESC LIMIT 1
    )
    WHERE captain_thread_id IS NULL AND id IN (
      SELECT child_thread_id FROM agent_delegations WHERE agent_id IS NOT NULL
    )
  `);
};
