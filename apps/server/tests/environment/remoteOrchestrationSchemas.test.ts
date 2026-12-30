import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { removeDir } from "../support/removeDir.ts";

const NOW = "2026-12-16T00:00:00.000Z";

const columnsOf = (db: Database, table: string): ReadonlyArray<string> =>
  db
    .query<{ readonly name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => column.name);

const namesOf = (db: Database, type: "index" | "table" | "trigger"): ReadonlyArray<string> =>
  db
    .query<{ readonly name: string }, [string]>(
      "SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%'",
    )
    .all(type)
    .map((row) => row.name);

const expectRemoteSchema = (db: Database) => {
  expect(columnsOf(db, "threads")).toContain("remote_thread_id");
  expect(columnsOf(db, "agent_delegations")).toEqual(
    expect.arrayContaining([
      "environment_id",
      "environment_name",
      "remote_delegation_id",
      "remote_thread_id",
    ]),
  );
  expect(namesOf(db, "index")).toEqual(
    expect.arrayContaining(["idx_threads_remote", "idx_delegations_remote"]),
  );
  expect(namesOf(db, "table")).toEqual(
    expect.arrayContaining([
      "remote_delegation_mirror",
      "remote_requests",
      "remote_outbox",
      "inbound_parents",
      "inbound_requests",
      "inbound_delegations",
      "lead_handoffs",
    ]),
  );
  expect(namesOf(db, "trigger")).toContain("agent_delegations_remote_orphan");
};

const insertProject = (db: Database, id: string) =>
  db
    .prepare(
      `INSERT INTO projects (id, name, path, is_git_repo, is_scratch, default_branch, created_at, updated_at)
       VALUES (?, ?, ?, 0, 0, 'main', ?, ?)`,
    )
    .run(id, id, `/tmp/${id}`, NOW, NOW);

const insertThread = (
  db: Database,
  id: string,
  projectId: string,
  options: { readonly environmentId?: string; readonly remoteThreadId?: string } = {},
) =>
  db
    .prepare(
      `INSERT INTO threads
         (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model,
          status_json, environment_id, environment_name, remote_thread_id, created_at, updated_at)
       VALUES (?, ?, 'p', 't', 'local', 'main', '/repo', 'claude', 'claude', 'm',
               '{"kind":"idle"}', ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      projectId,
      options.environmentId ?? null,
      options.environmentId === undefined ? null : "Laptop",
      options.remoteThreadId ?? null,
      NOW,
      NOW,
    );

const insertDelegation = (
  db: Database,
  input: {
    readonly id: string;
    readonly parentThreadId: string;
    readonly childThreadId: string;
    readonly status: string;
    readonly environmentId?: string;
    readonly remoteDelegationId?: string;
  },
) =>
  db
    .prepare(
      `INSERT INTO agent_delegations
         (id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json,
          status, bounce_count, max_bounces, environment_id, environment_name,
          remote_delegation_id, created_at)
       VALUES (?, ?, ?, 'workhorse', 'task', 'Worker', 'Do it', '{}', ?, 0, 3, ?, ?, ?, ?)`,
    )
    .run(
      input.id,
      input.parentThreadId,
      input.childThreadId,
      input.status,
      input.environmentId ?? null,
      input.environmentId === undefined ? null : "Laptop",
      input.remoteDelegationId ?? null,
      NOW,
    );

const legacyV0Schema = `
  CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, is_git_repo INTEGER NOT NULL DEFAULT 0, default_branch TEXT NOT NULL DEFAULT 'main', last_message TEXT, last_activity_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE provider_configs (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, binary_path TEXT NOT NULL DEFAULT '', launch_args TEXT NOT NULL DEFAULT '', default_model TEXT, default_effort TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE threads (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, project_name TEXT NOT NULL, title TEXT NOT NULL, runtime TEXT NOT NULL, branch TEXT NOT NULL, worktree_path TEXT, cwd TEXT NOT NULL, provider_id TEXT NOT NULL, provider_kind TEXT NOT NULL, model TEXT NOT NULL, effort TEXT, runtime_mode TEXT NOT NULL DEFAULT 'auto', interaction_mode TEXT NOT NULL DEFAULT 'default', status_json TEXT NOT NULL, settled_at TEXT, provider_session_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE turns (id TEXT PRIMARY KEY NOT NULL, thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, seq INTEGER NOT NULL, user_message TEXT NOT NULL, assistant_message TEXT NOT NULL DEFAULT '', thinking_text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT, duration_ms INTEGER, error TEXT, model_selection_json TEXT NOT NULL);
  CREATE TABLE agents (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT '', primary_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, runtime TEXT NOT NULL DEFAULT 'local', model_selection_json TEXT NOT NULL, model_stack_json TEXT NOT NULL DEFAULT '{}', instructions_md TEXT NOT NULL DEFAULT '', check_in_interval_minutes INTEGER, last_check_in_at TEXT, last_summary TEXT, needs_attention INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE agent_issues (id TEXT PRIMARY KEY NOT NULL, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, key TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'backlog', labels_json TEXT NOT NULL DEFAULT '[]', external_url TEXT, assigned_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL, pr_number INTEGER, pr_url TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(agent_id, key));
  CREATE TABLE agent_delegations (id TEXT PRIMARY KEY NOT NULL, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, role TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, brief TEXT NOT NULL, model_selection_json TEXT NOT NULL, status TEXT NOT NULL, issue_id TEXT REFERENCES agent_issues(id) ON DELETE SET NULL, pr_url TEXT, result_summary TEXT, created_at TEXT NOT NULL, completed_at TEXT);
  CREATE TABLE agent_delegation_questions (id TEXT PRIMARY KEY NOT NULL, delegation_id TEXT NOT NULL REFERENCES agent_delegations(id) ON DELETE CASCADE, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, child_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, parent_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL, kind TEXT NOT NULL DEFAULT 'other', question TEXT NOT NULL, attempted TEXT, context TEXT, status TEXT NOT NULL, answer TEXT, error TEXT, bounce_number INTEGER NOT NULL, created_at TEXT NOT NULL, answered_at TEXT);
`;

describe("remote orchestration SQLite schema", () => {
  it("creates every remote column, index, table, and trigger on a fresh database", () => {
    using db = new Database(":memory:");
    db.run("PRAGMA foreign_keys = ON;");
    applyScuttleMigrations(db);

    expectRemoteSchema(db);
  });

  it("adds the remote schema after a v0 delegation table rebuild", () => {
    using db = new Database(":memory:");
    db.run("PRAGMA foreign_keys = ON;");
    db.run(legacyV0Schema);
    db.run(`
      INSERT INTO provider_configs (id, kind, name, created_at, updated_at)
      VALUES ('claude', 'claude', 'Claude', '${NOW}', '${NOW}');
      INSERT INTO projects (id, name, path, created_at, updated_at)
      VALUES ('p1', 'Proj', '/tmp/proj', '${NOW}', '${NOW}');
      INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
      VALUES ('t-p', 'p1', 'Proj', 'Parent', 'local', 'main', '/tmp/proj', 'claude', 'claude', 'm', '{"kind":"idle"}', '${NOW}', '${NOW}'),
             ('t-c', 'p1', 'Proj', 'Child', 'local', 'main', '/tmp/proj', 'claude', 'claude', 'm', '{"kind":"idle"}', '${NOW}', '${NOW}');
      INSERT INTO agents (id, project_id, name, primary_thread_id, model_selection_json, created_at, updated_at)
      VALUES ('a1', 'p1', 'Bot', 't-p', '{}', '${NOW}', '${NOW}');
      INSERT INTO agent_delegations (id, agent_id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, created_at)
      VALUES ('d1', 'a1', 't-p', 't-c', 'workhorse', 'task', 'Legacy', 'Do it', '{}', 'completed', '${NOW}');
    `);

    applyScuttleMigrations(db);

    expectRemoteSchema(db);
    expect(
      db
        .query<{ readonly id: string }, []>("SELECT id FROM agent_delegations")
        .all()
        .map((r) => r.id),
    ).toEqual(["d1"]);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("is idempotent when a v12 database is reopened", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-remote-schema-"));
    const path = NodePath.join(dir, "state.sqlite");
    try {
      const first = new Database(path);
      applyScuttleMigrations(first);
      first.close();

      const reopened = new Database(path);
      applyScuttleMigrations(reopened);
      applyScuttleMigrations(reopened);
      expectRemoteSchema(reopened);
      expect(
        reopened.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()
          ?.user_version,
      ).toBe(23);
      reopened.close();
    } finally {
      removeDir(dir);
    }
  });

  it("marks existing workers and stand-ins as agent-started, and leaves real threads alone", () => {
    using db = new Database(":memory:");
    db.run("PRAGMA foreign_keys = ON;");
    applyScuttleMigrations(db);
    insertProject(db, "p1");
    for (const id of ["user", "worker", "stand-in", "moved-lead"]) insertThread(db, id, "p1");
    insertDelegation(db, {
      id: "d1",
      parentThreadId: "user",
      childThreadId: "worker",
      status: "completed",
    });
    const insertParent = db.prepare(
      `INSERT INTO inbound_parents (thread_id, origin_environment_id, origin_thread_id, project_id,
         caller_provider_kind, origin_depth, last_seen_at, handoff_id)
       VALUES (?, 'env_b', ?, 'p1', 'claude', 0, '${NOW}', ?)`,
    );
    insertParent.run("stand-in", "remote-1", null);
    insertParent.run("moved-lead", "remote-2", "handoff-1");
    db.run("PRAGMA user_version = 22");

    applyScuttleMigrations(db);

    expect(
      db
        .query<{ readonly id: string }, []>("SELECT id FROM threads WHERE spawned = 1 ORDER BY id")
        .all()
        .map((row) => row.id),
    ).toEqual(["stand-in", "worker"]);
  });

  it("rejects duplicate remote delegations within one environment", () => {
    using db = new Database(":memory:");
    db.run("PRAGMA foreign_keys = ON;");
    applyScuttleMigrations(db);
    insertProject(db, "p1");
    insertThread(db, "tp", "p1");
    insertThread(db, "tc1", "p1");
    insertThread(db, "tc2", "p1");
    insertThread(db, "tc3", "p1");
    insertThread(db, "tc4", "p1");

    insertDelegation(db, {
      id: "d1",
      parentThreadId: "tp",
      childThreadId: "tc1",
      status: "running",
      environmentId: "env-1",
      remoteDelegationId: "remote-1",
    });
    expect(() =>
      insertDelegation(db, {
        id: "d2",
        parentThreadId: "tp",
        childThreadId: "tc2",
        status: "running",
        environmentId: "env-1",
        remoteDelegationId: "remote-1",
      }),
    ).toThrow(/UNIQUE/);
    expect(() =>
      insertDelegation(db, {
        id: "d3",
        parentThreadId: "tp",
        childThreadId: "tc3",
        status: "running",
        environmentId: "env-2",
        remoteDelegationId: "remote-1",
      }),
    ).not.toThrow();
    expect(() =>
      insertDelegation(db, {
        id: "d4",
        parentThreadId: "tp",
        childThreadId: "tc4",
        status: "running",
      }),
    ).not.toThrow();
  });

  it("queues a cancel only when an active remote delegation is cascade-deleted", () => {
    using db = new Database(":memory:");
    db.run("PRAGMA foreign_keys = ON;");
    applyScuttleMigrations(db);
    insertProject(db, "p1");
    for (const id of [
      "tp-active",
      "tc-active",
      "tp-settled",
      "tc-settled",
      "tp-local",
      "tc-local",
    ]) {
      insertThread(db, id, "p1");
    }
    insertDelegation(db, {
      id: "d-active",
      parentThreadId: "tp-active",
      childThreadId: "tc-active",
      status: "running",
      environmentId: "env-1",
      remoteDelegationId: "remote-active",
    });
    insertDelegation(db, {
      id: "d-settled",
      parentThreadId: "tp-settled",
      childThreadId: "tc-settled",
      status: "completed",
      environmentId: "env-1",
      remoteDelegationId: "remote-settled",
    });
    insertDelegation(db, {
      id: "d-local",
      parentThreadId: "tp-local",
      childThreadId: "tc-local",
      status: "running",
      remoteDelegationId: "remote-local",
    });

    db.run("DELETE FROM threads WHERE id IN ('tp-active', 'tp-settled', 'tp-local')");

    const rows = db
      .query<
        {
          readonly id: string;
          readonly environment_id: string;
          readonly kind: string;
          readonly remote_id: string;
          readonly attempts: number;
          readonly last_error: string | null;
          readonly next_attempt_at: string;
          readonly created_at: string;
        },
        []
      >("SELECT * FROM remote_outbox")
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      environment_id: "env-1",
      kind: "cancel",
      remote_id: "remote-active",
      attempts: 0,
      last_error: null,
    });
    expect(rows[0]?.id).toMatch(/^[0-9a-f]{32}$/);
    expect(rows[0]?.next_attempt_at).toEqual(expect.any(String));
    expect(rows[0]?.created_at).toEqual(expect.any(String));
    expect(
      db.query<{ readonly n: number }, []>("SELECT COUNT(*) AS n FROM agent_delegations").get()?.n,
    ).toBe(0);
  });

  it("decodes remote_thread_id into Thread.remoteThreadId", () => {
    using db = new Database(":memory:");
    db.run("PRAGMA foreign_keys = ON;");
    applyScuttleMigrations(db);
    insertProject(db, "p1");
    insertThread(db, "t-remote", "p1", {
      environmentId: "env-1",
      remoteThreadId: "remote-thread-1",
    });

    expect(String(readThreadById(db, "t-remote")?.remoteThreadId)).toBe("remote-thread-1");
  });
});
