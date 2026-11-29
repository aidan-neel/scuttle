import type { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";

const NOW = "2026-11-29T00:00:00Z";

const gitSync = (cwd: string, ...args: string[]) => {
  const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
};

const findReferences = (db: Database, ids: ReadonlyArray<string>): ReadonlyArray<string> => {
  const tables = db
    .query<{ readonly name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .all();
  const hits: string[] = [];
  for (const { name } of tables) {
    const columns = db
      .query<{ readonly name: string }, []>(`SELECT name FROM pragma_table_info('${name}')`)
      .all();
    for (const column of columns) {
      for (const id of ids) {
        const found = db
          .query<{ readonly n: number }, [string]>(
            `SELECT COUNT(*) AS n FROM "${name}" WHERE instr(CAST("${column.name}" AS TEXT), ?) > 0`,
          )
          .get(id);
        if ((found?.n ?? 0) > 0) hits.push(`${name}.${column.name} -> ${id}`);
      }
    }
  }
  return hits;
};

const insertDelegation = (
  db: Database,
  input: {
    readonly id: string;
    readonly agentId: string | null;
    readonly projectId: string;
    readonly key: string;
    readonly parentThreadId: string;
    readonly childThreadId: string;
  },
) =>
  db
    .query(
      `INSERT INTO agent_delegations (id, project_id, agent_id, parent_thread_id, child_thread_id, role, kind, key, title, brief, model_selection_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'workhorse', 'task', ?, 'Work', 'Do it', '{}', 'running', ?)`,
    )
    .run(
      input.id,
      input.projectId,
      input.agentId,
      input.parentThreadId,
      input.childThreadId,
      input.key,
      NOW,
    );

describe("agent deletion", () => {
  let tempDir = "";
  let repo = "";

  beforeAll(() => {
    tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-agent-delete-"));
    repo = NodePath.join(tempDir, "widgets");
    NodeFS.mkdirSync(repo);
    gitSync(repo, "init", "-q", "-b", "main");
    gitSync(repo, "config", "user.email", "agent@example.com");
    gitSync(repo, "config", "user.name", "Agent");
    NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "# widgets\n");
    gitSync(repo, "add", ".");
    gitSync(repo, "commit", "-qm", "init");
  });

  afterAll(() => {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  });

  it("removes every row, worktree, and reference tied to the deleted agent and keeps other agents intact", async () => {
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { enableCheckInScheduler: false }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const project = yield* projects.create({ path: repo, name: "widgets" });
          const survivor = (yield* agents.list()).find((a) => a.projectId === project.id);
          if (survivor === undefined) throw new Error("Expected a seeded agent.");
          const doomed = yield* agents.create({ projectId: project.id, name: "Throwaway" });

          const worker = yield* threads.createIdle({
            projectId: project.id,
            title: "THRO-1",
            runtime: "worktree",
            branch: "main",
            modelSelection: doomed.modelSelection,
            setupWorktree: true,
            worker: { summary: "Worktree task" },
          });
          const grandchild = yield* threads.createIdle({
            projectId: project.id,
            title: "WIDG-2",
            runtime: "local",
            branch: "main",
            modelSelection: doomed.modelSelection,
            worker: { summary: "Nested task" },
          });
          expect(worker.worktreePath).toBeDefined();
          const worktreePath = worker.worktreePath ?? "";
          expect(NodeFS.existsSync(worktreePath)).toBe(true);

          insertDelegation(db, {
            id: "del-doomed",
            agentId: doomed.id,
            projectId: project.id,
            key: "THRO-1",
            parentThreadId: doomed.primaryThreadId,
            childThreadId: worker.id,
          });
          insertDelegation(db, {
            id: "del-nested",
            agentId: null,
            projectId: project.id,
            key: "WIDG-2",
            parentThreadId: worker.id,
            childThreadId: grandchild.id,
          });
          db.query(
            `INSERT INTO agent_delegation_questions (id, delegation_id, agent_id, child_thread_id, parent_thread_id, kind, question, status, bounce_number, created_at)
             VALUES ('q1', 'del-doomed', ?, ?, ?, 'missing_context', 'Which file?', 'pending', 0, ?)`,
          ).run(doomed.id, worker.id, doomed.primaryThreadId, NOW);
          db.query(
            `INSERT INTO pr_watches (id, thread_id, project_id, repo, pr_number, url, created_at, updated_at)
             VALUES ('w1', ?, ?, 'acme/widgets', 7, 'https://github.com/acme/widgets/pull/7', ?, ?)`,
          ).run(worker.id, project.id, NOW, NOW);
          db.query(
            `INSERT INTO scheduled_tasks (id, project_id, thread_id, name, prompt, created_at, updated_at)
             VALUES ('s1', ?, ?, 'Nightly', 'Check CI', ?, ?)`,
          ).run(project.id, doomed.primaryThreadId, NOW, NOW);
          db.query(
            `INSERT INTO model_tier_configs (scope_key, scope_kind, target_id, config_json, updated_at)
             VALUES (?, 'agent', ?, '{}', ?)`,
          ).run(`agent:${doomed.id}`, doomed.id, NOW);
          db.query(
            `INSERT INTO model_performance_runs (id, provider_id, model, thread_id, delegation_id, created_at)
             VALUES ('perf1', 'claude', 'claude-opus-5-5', ?, 'del-doomed', ?), ('perf2', 'claude', 'claude-opus-5-5', ?, NULL, ?)`,
          ).run(worker.id, NOW, doomed.primaryThreadId, NOW);

          yield* agents.createMemory(doomed.id, {
            category: "decision",
            title: "Ghost memory",
            content: "Nothing should survive.",
          });
          const ownIssue = yield* agents.createIssue(doomed.id, { title: "Own issue" });
          yield* agents.addIssueComment(doomed.id, ownIssue.id, { body: "On it" });
          const sharedIssue = yield* agents.createIssue(survivor.id, {
            title: "Shared issue",
            assignee: { kind: "agent", agentId: doomed.id },
            notifyAgent: false,
          });
          yield* agents.addIssueComment(survivor.id, sharedIssue.id, {
            body: "Handing off",
            actor: "agent",
            actorAgentId: doomed.id,
          });
          yield* agents.remove(doomed.id);

          const ghostIds = [
            doomed.id,
            doomed.primaryThreadId,
            worker.id,
            grandchild.id,
            "del-doomed",
          ];
          expect(findReferences(db, ghostIds)).toEqual([]);
          expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
          expect(NodeFS.existsSync(worktreePath)).toBe(false);

          const remainingIds = (yield* agents.list()).map((a) => a.id);
          expect(remainingIds).toContain(survivor.id);
          expect(remainingIds).not.toContain(doomed.id);
          const survivorIssues = yield* agents.listIssues(survivor.id);
          expect(survivorIssues.map((i) => [i.id, i.assignee.kind])).toEqual([
            [sharedIssue.id, "unassigned"],
          ]);
          expect((yield* threads.list()).map((t) => t.id)).toContain(survivor.primaryThreadId);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("does not reseed an agent for a project whose only agent was removed", async () => {
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { enableCheckInScheduler: false }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const project = yield* projects.create({ path: repo, name: "widgets" });
          const only = (yield* agents.list()).filter((a) => a.projectId === project.id);
          expect(only).toHaveLength(1);

          yield* agents.remove(only[0]!.id);

          const forProject = <A extends { readonly projectId: string }>(list: ReadonlyArray<A>) =>
            list.filter((a) => a.projectId === project.id);
          expect(forProject(yield* agents.list())).toEqual([]);
          expect(forProject(yield* agents.list())).toEqual([]);

          const recreated = yield* agents.create({ projectId: project.id, name: "Second" });
          expect(forProject(yield* agents.list()).map((a) => a.id)).toEqual([recreated.id]);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });
});
