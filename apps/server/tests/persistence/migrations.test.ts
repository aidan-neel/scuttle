import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as SkillService from "../../src/services/SkillService.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import {
  insertHistoryAgent,
  insertHistoryProject,
  insertHistoryThread,
  insertHistoryWorkerDelegation,
} from "../support/threadHistoryFixtures.ts";
import { removeDir } from "../support/removeDir.ts";

describe("versioned migrations and skill header scanning", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      removeDir(tempDirs.pop()!);
    }
  });

  it("migrates v28 agents and delegated children once, preserving legacy data", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.exec(`
      DROP TABLE thread_captains;
      DROP INDEX idx_threads_captain;
      ALTER TABLE threads DROP COLUMN captain_thread_id;
      PRAGMA user_version=28;
    `);
    insertHistoryProject(db, "p", "Test");
    for (const id of ["lead", "child"]) {
      insertHistoryThread(db, { id, projectId: "p", title: id, updatedAt: "t" });
    }
    insertHistoryAgent(db, { id: "a", projectId: "p", primaryThreadId: "lead" });
    insertHistoryAgent(db, { id: "orphan", projectId: "p", primaryThreadId: "missing" });
    insertHistoryWorkerDelegation(db, {
      id: "d",
      agentId: "a",
      parentThreadId: "lead",
      childThreadId: "child",
      title: "Work",
    });
    db.run(`UPDATE agents SET identicon_style='orb:blue', purpose='Ship', pinned=1,
      model_stack_json='{"high":{"providerId":"claude","providerKind":"claude","model":"m"}}',
      check_in_interval_minutes=45`);
    const agents = db.query("SELECT * FROM agents").all();
    expect(applyScuttleMigrations(db)).toBe(true);
    expect(db.query("SELECT * FROM agents").all()).toEqual(agents);
    expect(db.query("SELECT * FROM thread_captains").all()).toEqual([
      expect.objectContaining({
        thread_id: "lead",
        legacy_agent_id: "a",
        name: "a",
        description: "Ship",
        pinned: 1,
        avatar_json: '{"kind":"preset","shape":"orb","color":"blue"}',
        default_model_stack_json:
          '{"high":{"providerId":"claude","providerKind":"claude","model":"m"}}',
        check_in_interval_minutes: 45,
      }),
    ]);
    expect(db.query("SELECT captain_thread_id FROM threads WHERE id='child'").get()).toEqual({
      captain_thread_id: "lead",
    });
    db.exec("DELETE FROM thread_captains; CREATE TABLE unrelated(id TEXT)");
    expect(applyScuttleMigrations(db)).toBe(false);
    expect(db.query("SELECT * FROM thread_captains").all()).toEqual([]);
  });

  it("adds pending dispatch and queue metadata to v13 once", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.exec(
      "ALTER TABLE agent_delegations DROP COLUMN dispatch_json; ALTER TABLE agent_delegations DROP COLUMN queue_reason; PRAGMA user_version = 13;",
    );
    expect(applyScuttleMigrations(db)).toBe(true);
    expect(applyScuttleMigrations(db)).toBe(false);
    expect(db.query("SELECT dispatch_json, queue_reason FROM agent_delegations").all()).toEqual([]);
  });

  it("adds the held turn of a finished worker to a v16 database once", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.exec("ALTER TABLE agent_delegations DROP COLUMN held_turn_id; PRAGMA user_version = 16;");
    expect(applyScuttleMigrations(db)).toBe(true);
    expect(applyScuttleMigrations(db)).toBe(false);
    expect(db.query("SELECT held_turn_id FROM agent_delegations").all()).toEqual([]);
  });

  it("adds the model fallback of a worker to a v18 database once", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.exec(
      "ALTER TABLE agent_delegations DROP COLUMN model_fallback_json; PRAGMA user_version = 18;",
    );
    expect(applyScuttleMigrations(db)).toBe(true);
    expect(applyScuttleMigrations(db)).toBe(false);
    expect(db.query("SELECT model_fallback_json FROM agent_delegations").all()).toEqual([]);
  });

  it("adds worktree startup state to a v12 database once", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.exec(
      "ALTER TABLE agent_delegations DROP COLUMN worktree_start_json; PRAGMA user_version = 12;",
    );
    expect(applyScuttleMigrations(db)).toBe(true);
    expect(applyScuttleMigrations(db)).toBe(false);
    expect(db.query("SELECT worktree_start_json FROM agent_delegations").all()).toEqual([]);
  });

  it("adds automation and run metadata to a v10 schedule database exactly once", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.exec(`ALTER TABLE scheduled_tasks DROP COLUMN automation_json;
      ALTER TABLE scheduled_task_runs DROP COLUMN triage_json;
      ALTER TABLE scheduled_task_runs DROP COLUMN cost_usd;
      PRAGMA user_version = 10;`);
    expect(applyScuttleMigrations(db)).toBe(true);
    expect(applyScuttleMigrations(db)).toBe(false);
    expect(db.query("SELECT automation_json FROM scheduled_tasks").all()).toEqual([]);
    expect(db.query("SELECT triage_json,cost_usd FROM scheduled_task_runs").all()).toEqual([]);
  });

  it("initializes fresh DB at user_version 31 with nullable agent_id and provider_configs.home_path idempotently", () => {
    const db = new Database(":memory:");
    try {
      db.run("PRAGMA foreign_keys = ON;");
      applyScuttleMigrations(db);

      const version = db
        .query<{ readonly user_version: number }, []>("PRAGMA user_version")
        .get()?.user_version;
      expect(version).toBe(31);

      const delegationCols = db
        .query<{ readonly name: string; readonly notnull: number }, []>(
          "PRAGMA table_info(agent_delegations)",
        )
        .all();
      expect(delegationCols.find((c) => c.name === "agent_id")?.notnull).toBe(0);
      expect(delegationCols.some((c) => c.name === "parent_notified_at")).toBe(true);
      expect(delegationCols.some((c) => c.name === "bounce_count")).toBe(true);
      expect(delegationCols.some((c) => c.name === "max_bounces")).toBe(true);
      expect(delegationCols.some((c) => c.name === "key")).toBe(true);

      const providerCols = db
        .query<{ readonly name: string }, []>("PRAGMA table_info(provider_configs)")
        .all();
      expect(providerCols.some((c) => c.name === "home_path")).toBe(true);
      expect(providerCols.some((c) => c.name === "shadow_home_path")).toBe(true);
      expect(providerCols.some((c) => c.name === "env_json")).toBe(true);
      expect(providerCols.some((c) => c.name === "acp_registry_json")).toBe(false);

      const indexes = db
        .query<{ readonly name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all()
        .map((r) => r.name);
      expect(indexes).toContain("idx_threads_non_idle");
      expect(indexes).toContain("idx_turns_running");
      expect(indexes).toContain("idx_activities_running");
      expect(indexes).toContain("idx_approvals_pending");
      expect(indexes).toContain("idx_agent_delegations_active");
      expect(indexes).toContain("idx_agent_delegation_questions_pending");
      expect(indexes).toContain("idx_agent_issue_activities_comments");

      applyScuttleMigrations(db);
      const versionAfterSecond = db
        .query<{ readonly user_version: number }, []>("PRAGMA user_version")
        .get()?.user_version;
      expect(versionAfterSecond).toBe(31);
    } finally {
      db.close();
    }
  });

  it("opens a v7 database without retired registry providers and preserves other accounts", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.run(`
      ALTER TABLE provider_configs ADD COLUMN acp_registry_json TEXT;
      INSERT INTO provider_configs (id, kind, name, created_at, updated_at) VALUES
        ('old-agent', 'acp-registry', 'Old agent', 't', 't'),
        ('work', 'opencode', 'Work', 't', 't');
      PRAGMA user_version = 7;
    `);

    applyScuttleMigrations(db);

    expect(db.query("SELECT id FROM provider_configs").all()).toEqual([{ id: "work" }]);
    expect(applyScuttleMigrations(db)).toBe(false);
  });

  it("upgrades v1 DB to v14 by adding idx_threads_non_idle and v3 columns", () => {
    const db = new Database(":memory:");
    try {
      db.run("PRAGMA foreign_keys = ON;");
      applyScuttleMigrations(db);
      db.run("DROP INDEX idx_threads_non_idle;");
      db.run("PRAGMA user_version = 1;");

      applyScuttleMigrations(db);

      expect(
        db.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()?.user_version,
      ).toBe(31);
      const indexes = db
        .query<{ readonly name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all()
        .map((r) => r.name);
      expect(indexes).toContain("idx_threads_non_idle");
    } finally {
      db.close();
    }
  });

  it("upgrades v2 DB to v14 by adding delegation key and thread active_runtime columns", () => {
    const db = new Database(":memory:");
    try {
      applyScuttleMigrations(db);
      db.run("ALTER TABLE agent_delegations DROP COLUMN key;");
      db.run("ALTER TABLE threads DROP COLUMN active_runtime;");
      db.run("PRAGMA user_version = 2;");

      applyScuttleMigrations(db);

      const columnsOf = (table: string) =>
        db
          .query<{ readonly name: string }, []>(`PRAGMA table_info(${table})`)
          .all()
          .map((c) => c.name);
      expect(columnsOf("agent_delegations")).toContain("key");
      expect(columnsOf("threads")).toContain("active_runtime");
      expect(
        db.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()?.user_version,
      ).toBe(31);
    } finally {
      db.close();
    }
  });

  it("keeps older checkpoint totals when adding file details to a v6 database", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.run(`
      ALTER TABLE thread_checkpoints DROP COLUMN files_json;
      INSERT INTO thread_checkpoints (id, thread_id, ordinal, ref, commit_oid, files_changed, created_at)
      VALUES ('cp', 'thread', 1, 'ref', 'oid', 3, 't');
      PRAGMA user_version = 6;
    `);

    applyScuttleMigrations(db);

    expect(db.query("SELECT files_changed, files_json FROM thread_checkpoints").get()).toEqual({
      files_changed: 3,
      files_json: null,
    });
  });

  it("upgrades a v5 DB to a unique agents.primary_thread_id index that rejects a second Bot on one thread", () => {
    const db = new Database(":memory:");
    try {
      db.run("PRAGMA foreign_keys = OFF;");
      applyScuttleMigrations(db);
      db.run("DROP INDEX idx_agents_primary_thread_unique;");
      db.run("CREATE INDEX idx_agents_primary_thread_id ON agents(primary_thread_id);");
      db.run("PRAGMA user_version = 5;");

      applyScuttleMigrations(db);

      const indexes = db
        .query<{ readonly name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all()
        .map((r) => r.name);
      expect(indexes).toContain("idx_agents_primary_thread_unique");
      expect(indexes).not.toContain("idx_agents_primary_thread_id");
      const insertAgent = (id: string) =>
        db
          .query(
            `INSERT INTO agents (id, project_id, name, purpose, primary_thread_id, runtime, model_selection_json, model_stack_json, instructions_md, pinned, needs_attention, created_at, updated_at)
             VALUES (?, 'p', 'Bot', '', 'thread-1', 'local', '{}', '{}', '', 0, 0, 't', 't')`,
          )
          .run(id);
      insertAgent("agent-1");
      expect(() => insertAgent("agent-2")).toThrow(/UNIQUE/);
      applyScuttleMigrations(db);
    } finally {
      db.close();
    }
  });

  it("adds cache-write tokens to v3 performance rows without losing their measurements", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.run(`
      ALTER TABLE model_performance_runs DROP COLUMN cache_write_tokens;
      INSERT INTO model_performance_runs (id, provider_id, model, cost_usd, created_at)
      VALUES ('run-1', 'claude', 'claude-opus-5-5', 0.35, '2026-11-20T00:00:00Z');
      PRAGMA user_version = 3;
    `);

    applyScuttleMigrations(db);
    applyScuttleMigrations(db);

    expect(
      db.query("SELECT cost_usd, cache_write_tokens FROM model_performance_runs").all(),
    ).toEqual([{ cost_usd: 0.35, cache_write_tokens: 0 }]);
  });

  it("drops interrupted-turn estimates from v4 session cost baselines", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    const insertThread = db.query(
      `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id,
         provider_kind, model, status_json, created_at, updated_at,
         cost_session_id, cost_session_usd, cost_session_models)
       VALUES (?1, 'p1', 'p', 't', 'local', 'main', '/p', 'claude', 'claude', 'm', '{"kind":"idle"}',
         '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 's1', ?2, ?3)`,
    );
    const models = [
      { model: "a", costUsd: 1.5, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      { model: "b", costUsd: 0.5, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
    ];
    insertThread.run("reported", 2.75, JSON.stringify(models));
    insertThread.run("estimated-only", 0.75, "[]");
    insertThread.run("no-models", 0.4, null);
    db.run("PRAGMA user_version = 4;");

    applyScuttleMigrations(db);

    expect(db.query("SELECT id, cost_session_usd FROM threads ORDER BY id").all()).toEqual([
      { id: "estimated-only", cost_session_usd: 0 },
      { id: "no-models", cost_session_usd: 0.4 },
      { id: "reported", cost_session_usd: 2 },
    ]);
  });

  it("upgrades legacy v0 DB with NOT NULL agent_delegations.agent_id and missing provider_configs.home_path while preserving rows", () => {
    const db = new Database(":memory:");
    try {
      db.run("PRAGMA foreign_keys = ON;");
      db.run(`
        CREATE TABLE scuttle_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
        CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, is_git_repo INTEGER NOT NULL DEFAULT 0, default_branch TEXT NOT NULL DEFAULT 'main', last_message TEXT, last_activity_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE provider_configs (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, binary_path TEXT NOT NULL DEFAULT '', launch_args TEXT NOT NULL DEFAULT '', default_model TEXT, default_effort TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE threads (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, project_name TEXT NOT NULL, title TEXT NOT NULL, runtime TEXT NOT NULL, branch TEXT NOT NULL, worktree_path TEXT, cwd TEXT NOT NULL, provider_id TEXT NOT NULL, provider_kind TEXT NOT NULL, model TEXT NOT NULL, effort TEXT, runtime_mode TEXT NOT NULL DEFAULT 'auto', interaction_mode TEXT NOT NULL DEFAULT 'default', status_json TEXT NOT NULL, settled_at TEXT, provider_session_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE turns (id TEXT PRIMARY KEY NOT NULL, thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, seq INTEGER NOT NULL, user_message TEXT NOT NULL, assistant_message TEXT NOT NULL DEFAULT '', thinking_text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT, duration_ms INTEGER, error TEXT, model_selection_json TEXT NOT NULL);
        CREATE TABLE agents (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT '', primary_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, runtime TEXT NOT NULL DEFAULT 'local', model_selection_json TEXT NOT NULL, model_stack_json TEXT NOT NULL DEFAULT '{}', instructions_md TEXT NOT NULL DEFAULT '', check_in_interval_minutes INTEGER, last_check_in_at TEXT, last_summary TEXT, needs_attention INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE agent_issues (id TEXT PRIMARY KEY NOT NULL, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, key TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'backlog', labels_json TEXT NOT NULL DEFAULT '[]', external_url TEXT, assigned_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL, pr_number INTEGER, pr_url TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(agent_id, key));
        CREATE TABLE agent_delegations (id TEXT PRIMARY KEY NOT NULL, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, role TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, brief TEXT NOT NULL, model_selection_json TEXT NOT NULL, status TEXT NOT NULL, issue_id TEXT REFERENCES agent_issues(id) ON DELETE SET NULL, pr_url TEXT, result_summary TEXT, created_at TEXT NOT NULL, completed_at TEXT);
        CREATE TABLE agent_delegation_questions (id TEXT PRIMARY KEY NOT NULL, delegation_id TEXT NOT NULL REFERENCES agent_delegations(id) ON DELETE CASCADE, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, parent_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL, kind TEXT NOT NULL DEFAULT 'other', question TEXT NOT NULL, attempted TEXT, context TEXT, status TEXT NOT NULL, answer TEXT, error TEXT, bounce_number INTEGER NOT NULL, created_at TEXT NOT NULL, answered_at TEXT);
      `);
      const now = "2026-11-20T00:00:00Z";
      db.run(
        `INSERT INTO provider_configs (id, kind, name, created_at, updated_at) VALUES ('claude', 'claude', 'Claude Code', '${now}', '${now}');
         INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'Proj', '/tmp/proj', '${now}', '${now}');
         INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
         VALUES ('t-p', 'p1', 'Proj', 'Parent', 'local', 'main', '/tmp/proj', 'claude', 'claude', 'claude-opus-5-5', '{"kind":"idle"}', '${now}', '${now}'),
                ('t-c', 'p1', 'Proj', 'Child', 'local', 'main', '/tmp/proj', 'claude', 'claude', 'claude-opus-5-5', '{"kind":"idle"}', '${now}', '${now}');
         INSERT INTO agents (id, project_id, name, primary_thread_id, model_selection_json, created_at, updated_at)
         VALUES ('a1', 'p1', 'Captain', 't-p', '{"providerId":"claude","providerKind":"claude","model":"claude-opus-5-5"}', '${now}', '${now}');
         INSERT INTO agent_delegations (id, agent_id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, created_at)
         VALUES ('d1', 'a1', 't-p', 't-c', 'workhorse', 'task', 'Legacy task', 'Do work', '{"providerId":"claude","providerKind":"claude","model":"claude-opus-5-5"}', 'completed', '${now}');
         INSERT INTO agent_delegation_questions (id, delegation_id, agent_id, child_thread_id, parent_thread_id, kind, question, status, bounce_number, created_at)
         VALUES ('q1', 'd1', 'a1', 't-c', 't-p', 'other', 'Legacy question', 'answered', 1, '${now}');`,
      );

      expect(
        db.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()?.user_version,
      ).toBe(0);

      applyScuttleMigrations(db);

      expect(
        db.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()?.user_version,
      ).toBe(31);
      expect(
        db.query<{ readonly foreign_keys: number }, []>("PRAGMA foreign_keys").get()?.foreign_keys,
      ).toBe(1);

      const providerCols = db
        .query<{ readonly name: string }, []>("PRAGMA table_info(provider_configs)")
        .all();
      expect(providerCols.some((c) => c.name === "home_path")).toBe(true);
      expect(
        db
          .query<{ readonly id: string }, []>("SELECT id FROM provider_configs WHERE id = 'claude'")
          .get()?.id,
      ).toBe("claude");

      const delegationCols = db
        .query<{ readonly name: string; readonly notnull: number }, []>(
          "PRAGMA table_info(agent_delegations)",
        )
        .all();
      expect(delegationCols.find((c) => c.name === "agent_id")?.notnull).toBe(0);
      expect(delegationCols.some((c) => c.name === "key")).toBe(true);
      const preservedDelegation = db
        .query<
          {
            readonly id: string;
            readonly title: string;
            readonly parent_notified_at: string | null;
          },
          []
        >("SELECT id, title, parent_notified_at FROM agent_delegations WHERE id = 'd1'")
        .get();
      expect(preservedDelegation).toEqual({
        id: "d1",
        title: "Legacy task",
        parent_notified_at: now,
      });
      const legacy = readDelegationByDelegationId(db, "d1");
      expect(legacy?.key).toBeUndefined();
      expect(legacy?.link).toBe("[Legacy task](scuttle-thread://t-c)");

      const questionCols = db
        .query<{ readonly name: string; readonly notnull: number }, []>(
          "PRAGMA table_info(agent_delegation_questions)",
        )
        .all();
      expect(questionCols.find((c) => c.name === "agent_id")?.notnull).toBe(0);
      expect(
        db
          .query<{ readonly question: string }, []>(
            "SELECT question FROM agent_delegation_questions WHERE id = 'q1'",
          )
          .get()?.question,
      ).toBe("Legacy question");
    } finally {
      db.close();
    }
  });

  it("parses frontmatter for normal and >4KB skill files lazily", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-skill-header-"));
    tempDirs.push(root);
    const shortDir = NodePath.join(root, "skills", "short-skill");
    const longBodyDir = NodePath.join(root, "skills", "long-body-skill");
    const longHeaderDir = NodePath.join(root, "skills", "long-header-skill");
    NodeFS.mkdirSync(shortDir, { recursive: true });
    NodeFS.mkdirSync(longBodyDir, { recursive: true });
    NodeFS.mkdirSync(longHeaderDir, { recursive: true });

    NodeFS.writeFileSync(
      NodePath.join(shortDir, "SKILL.md"),
      "---\nname: short-skill\ndescription: Short skill\n---\n\n# Short\n",
    );
    NodeFS.writeFileSync(
      NodePath.join(longBodyDir, "SKILL.md"),
      `---\nname: long-body-skill\ndescription: Large body\n---\n\n${"x".repeat(10_000)}\n`,
    );
    NodeFS.writeFileSync(
      NodePath.join(longHeaderDir, "SKILL.md"),
      `---\nname: long-header-skill\nnotes: "${"y".repeat(4500)}"\ndescription: Fallback full read\n---\n\n# Body\n`,
    );

    const scanned = SkillService.scanVendoredSkills(root);
    expect(scanned.map((s) => ({ id: s.id, name: s.name, description: s.description }))).toEqual([
      { id: "long-body-skill", name: "long-body-skill", description: "Large body" },
      { id: "long-header-skill", name: "long-header-skill", description: "Fallback full read" },
      { id: "short-skill", name: "short-skill", description: "Short skill" },
    ]);

    const configLayer = ServerConfig.layer({ skillsRoot: root, dbPath: ":memory:" });
    const skillLayer = SkillService.layer.pipe(
      Layer.provide(Sqlite.layer.pipe(Layer.provide(configLayer))),
      Layer.provide(EventBus.layer),
      Layer.provide(configLayer),
    );
    const listed = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SkillService.SkillService;
        const lateDir = NodePath.join(root, "skills", "late-added-skill");
        NodeFS.mkdirSync(lateDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(lateDir, "SKILL.md"),
          "---\nname: late-added-skill\ndescription: Added before first list\n---\n",
        );
        return yield* svc.list();
      }).pipe(Effect.provide(skillLayer)),
    );
    expect(listed).toHaveLength(4);
    expect(listed.some((s) => s.id === "late-added-skill")).toBe(true);
  });
});
