import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ServerPushEvent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { purgeOrphanedAgentRows } from "../../src/services/agent/agentMaintenanceStore.ts";

const makeGitRepo = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-agent-rm-"));
  const repo = NodePath.join(root, "repo");
  NodeFS.mkdirSync(repo, { recursive: true });
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: repo });
  Bun.spawnSync(["git", "config", "user.email", "t@e.co"], { cwd: repo });
  Bun.spawnSync(["git", "config", "user.name", "T"], { cwd: repo });
  NodeFS.writeFileSync(NodePath.join(repo, "app.txt"), "v0\n");
  Bun.spawnSync(["git", "add", "."], { cwd: repo });
  Bun.spawnSync(["git", "commit", "-qm", "init"], { cwd: repo });
  return { root, repo };
};

const waitUntil = async (fn: () => boolean, ms = 4_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (fn()) return;
  throw new Error("Timed out waiting for condition.");
};

const checkpointRefs = (repo: string, threadId: string) =>
  Bun.spawnSync(
    ["git", "for-each-ref", "--format=%(refname)", `refs/scuttle/checkpoints/${threadId}/`],
    { cwd: repo },
  )
    .stdout.toString()
    .trim();

const branchRef = (repo: string, branch: string) =>
  Bun.spawnSync(["git", "for-each-ref", "--format=%(refname)", `refs/heads/${branch}`], {
    cwd: repo,
  })
    .stdout.toString()
    .trim();

const AGENT_TABLES = [
  "agent_memories",
  "agent_memories_fts",
  "agent_issues",
  "agent_issue_activities",
  "agent_checkins",
  "agent_delegations",
  "agent_delegation_questions",
] as const;

const countWhere = (db: Database, table: string, column: string, value: string) =>
  db
    .query<{ readonly n: number }, [string]>(
      `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`,
    )
    .get(value)?.n ?? 0;

describe("agent removal", () => {
  const tempRoots: string[] = [];
  afterEach(() => {
    while (tempRoots.length > 0) NodeFS.rmSync(tempRoots.pop()!, { recursive: true, force: true });
  });

  it("purges the agent's threads, workers, worktrees, notes, issues, schedules, watches, and tier overrides while keeping other agents and user threads", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    const runningChildren = new Set<string>();
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (!input.prompt.includes("delegated")) return { finalText: "Done" };
        runningChildren.add(input.cwd);
        await new Promise<void>((r) => input.signal.addEventListener("abort", () => r()));
        return { interrupted: true };
      },
    );
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    const events: ServerPushEvent[] = [];
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const unsub = (yield* EventBus.EventBus).subscribe((e) => events.push(e));
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "scuttle" });
          const doomed = (yield* agents.list()).find((a) => a.projectId === proj.id)!;
          const keeper = yield* agents.create({ projectId: proj.id, name: "Keeper" });
          const userThread = yield* threads.createIdle({
            projectId: proj.id,
            title: "User thread",
            runtime: "local",
            branch: "main",
            modelSelection: doomed.modelSelection,
          });

          yield* agents.createMemory(doomed.id, {
            category: "fact",
            title: "Bootstrap is the coordinator",
            content: "Stale note",
          });
          yield* agents.createMemory(keeper.id, { category: "fact", title: "Keep", content: "Me" });
          const issue = yield* agents.createIssue(doomed.id, { title: "Doomed issue" });
          yield* agents.addIssueComment(doomed.id, issue.id, { body: "note" });
          yield* agents.runCheckIn(doomed.id, { promptAgent: false });

          const child = yield* agents.delegateTask(doomed.id, {
            role: "medium",
            kind: "task",
            title: "Worker in a worktree",
            brief: "Work",
            runtime: "worktree",
          });
          const childThread = readThreadOrThrow(db, child.childThreadId);
          expect(childThread.worktreePath).toBeDefined();
          const grandchild = yield* agents.delegateFromThread(child.childThreadId, {
            title: "Nested worker",
            brief: "Nested",
            runtime: "local",
          });
          yield* Effect.promise(() => waitUntil(() => runningChildren.size === 2));

          const now = new Date().toISOString();
          db.prepare(
            "INSERT INTO scheduled_tasks (id, project_id, thread_id, name, prompt, created_at, updated_at) VALUES ('st-1', ?, ?, 'nightly', 'go', ?, ?)",
          ).run(proj.id, doomed.primaryThreadId, now, now);
          db.prepare(
            "INSERT INTO pr_watches (id, thread_id, project_id, repo, pr_number, url, created_at, updated_at) VALUES ('pw-1', ?, ?, 'acme/repo', 7, 'https://github.com/acme/repo/pull/7', ?, ?)",
          ).run(child.childThreadId, proj.id, now, now);
          db.prepare(
            "INSERT INTO model_tier_configs (scope_key, scope_kind, target_id, config_json, updated_at) VALUES (?, 'agent', ?, '{}', ?)",
          ).run(`agent:${doomed.id}`, doomed.id, now);

          // The worker's checkpoint refs live in the shared repository, not in its worktree.
          yield* Effect.promise(() =>
            waitUntil(() => checkpointRefs(repo, child.childThreadId) !== ""),
          );

          yield* agents.remove(doomed.id);

          const removedThreads = [
            doomed.primaryThreadId,
            child.childThreadId,
            grandchild.childThreadId,
          ];
          for (const threadId of removedThreads) {
            expect(countWhere(db, "threads", "id", threadId)).toBe(0);
            expect(checkpointRefs(repo, threadId)).toBe("");
            expect(events.some((e) => e.kind === "thread.deleted" && e.threadId === threadId)).toBe(
              true,
            );
          }
          expect(NodeFS.existsSync(childThread.worktreePath!)).toBe(false);
          expect(branchRef(repo, childThread.branch)).toBe("");
          for (const table of AGENT_TABLES) {
            expect(countWhere(db, table, "agent_id", doomed.id)).toBe(0);
          }
          expect(countWhere(db, "agent_delegations", "id", grandchild.id)).toBe(0);
          expect(countWhere(db, "agents", "id", doomed.id)).toBe(0);
          expect(countWhere(db, "scheduled_tasks", "id", "st-1")).toBe(0);
          expect(countWhere(db, "pr_watches", "id", "pw-1")).toBe(0);
          expect(countWhere(db, "model_tier_configs", "target_id", doomed.id)).toBe(0);
          expect(events.some((e) => e.kind === "schedule.deleted" && e.taskId === "st-1")).toBe(
            true,
          );
          expect(events.some((e) => e.kind === "prWatch.deleted" && e.watchId === "pw-1")).toBe(
            true,
          );
          expect(events.some((e) => e.kind === "agent.deleted" && e.agentId === doomed.id)).toBe(
            true,
          );

          expect(countWhere(db, "agents", "id", keeper.id)).toBe(1);
          expect(countWhere(db, "agent_memories", "agent_id", keeper.id)).toBe(1);
          expect(countWhere(db, "threads", "id", keeper.primaryThreadId)).toBe(1);
          expect(countWhere(db, "threads", "id", userThread.id)).toBe(1);
          unsub();
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });

  it("does not reseed a project whose last agent was removed until the user adds one again", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const proj = yield* projects.create({ path: repo, name: "scuttle" });
          const ids = Effect.map(agents.list(), (all) =>
            all.filter((a) => a.projectId === proj.id).map((a) => a.id),
          );
          const [seeded] = yield* ids;
          const second = yield* agents.create({ projectId: proj.id, name: "Second" });

          yield* agents.remove(second.id);
          expect(yield* ids).toEqual([seeded!]);
          yield* agents.remove(seeded!);
          expect(yield* ids).toEqual([]);
          expect(yield* ids).toEqual([]);

          const added = yield* agents.create({ projectId: proj.id, name: "Back" });
          expect(yield* ids).toEqual([added.id]);
          const { db } = yield* Sqlite.SqliteDatabase;
          expect(db.query("SELECT agent_removed FROM projects WHERE id = ?").get(proj.id)).toEqual({
            agent_removed: 0,
          });
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("purges rows of agents that no longer exist without touching live agents or thread delegations", () => {
    const db = new Database(":memory:");
    try {
      applyScuttleMigrations(db);
      const now = "2026-11-29T00:00:00Z";
      const sel = '{"providerId":"claude","providerKind":"claude","model":"m"}';
      db.run(`
        INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p', 'P', '/tmp/p', '${now}', '${now}');
        INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
        VALUES ('t1', 'p', 'P', 'Live', 'local', 'main', '/tmp/p', 'claude', 'claude', 'm', '{"kind":"idle"}', '${now}', '${now}'),
               ('t2', 'p', 'P', 'Child', 'local', 'main', '/tmp/p', 'claude', 'claude', 'm', '{"kind":"idle"}', '${now}', '${now}');
        INSERT INTO agents (id, project_id, name, primary_thread_id, model_selection_json, created_at, updated_at)
        VALUES ('live', 'p', 'Live', 't1', '${sel}', '${now}', '${now}');
      `);
      db.run("PRAGMA foreign_keys = OFF;");
      db.run(`
        INSERT INTO agent_memories (id, agent_id, category, title, content, created_at, updated_at)
        VALUES ('m-live', 'live', 'fact', 'keep', 'keep', '${now}', '${now}'),
               ('m-ghost', 'ghost', 'fact', 'Bootstrap', 'ghost', '${now}', '${now}');
        INSERT INTO agent_memories_fts (id, agent_id, title, content) VALUES ('m-ghost', 'ghost', 'Bootstrap', 'ghost');
        INSERT INTO agent_issues (id, agent_id, key, title, created_at, updated_at) VALUES ('i-ghost', 'ghost', 'BOOT-1', 'x', '${now}', '${now}');
        INSERT INTO agent_checkins (id, agent_id, summary, created_at) VALUES ('c-ghost', 'ghost', 's', '${now}');
        INSERT INTO agent_delegations (id, agent_id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, created_at)
        VALUES ('d-ghost', 'ghost', 't1', 't2', 'medium', 'task', 'x', 'x', '${sel}', 'completed', '${now}'),
               ('d-thread', NULL, 't1', 't2', 'medium', 'task', 'x', 'x', '${sel}', 'completed', '${now}');
        INSERT INTO model_tier_configs (scope_key, scope_kind, target_id, config_json, updated_at) VALUES ('agent:ghost', 'agent', 'ghost', '{}', '${now}');
      `);

      expect(purgeOrphanedAgentRows(db)).toBeGreaterThan(0);
      expect(purgeOrphanedAgentRows(db)).toBe(0);
      const ids = (sql: string) =>
        db
          .query<{ readonly id: string }, []>(sql)
          .all()
          .map((r) => r.id);
      expect(ids("SELECT id FROM agent_memories")).toEqual(["m-live"]);
      expect(ids("SELECT id FROM agent_delegations")).toEqual(["d-thread"]);
      for (const table of ["agent_memories_fts", "agent_issues", "agent_checkins"]) {
        expect(ids(`SELECT id FROM ${table} WHERE agent_id = 'ghost'`)).toEqual([]);
      }
      expect(
        ids("SELECT scope_key AS id FROM model_tier_configs WHERE scope_kind = 'agent'"),
      ).toEqual([]);
      expect(ids("SELECT id FROM threads ORDER BY id")).toEqual(["t1", "t2"]);
    } finally {
      db.close();
    }
  });
});

const readThreadOrThrow = (db: Database, threadId: string) => {
  const row = db
    .query<{ readonly worktree_path: string | null; readonly branch: string }, [string]>(
      "SELECT worktree_path, branch FROM threads WHERE id = ?",
    )
    .get(threadId);
  if (!row) throw new Error(`Thread ${threadId} missing.`);
  return { worktreePath: row.worktree_path ?? undefined, branch: row.branch };
};
