import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { createProjectAgent } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

describe("cleanup of removed agents", () => {
  const temp = useTempDirs();

  const isolatedAgent = Effect.fn(function* (repo: string) {
    const agents = yield* AgentService.AgentService;
    const threads = yield* ThreadService.ThreadService;
    const { project } = yield* createProjectAgent(repo, "cleanup");
    const agent = yield* agents.create({
      projectId: project.id,
      name: "Isolated",
      runtime: "worktree",
    });
    const thread = yield* threads.get(agent.primaryThreadId);
    return { agent, thread };
  });

  it("finishes the cleanup of a removed thread after a restart", async () => {
    const { repo } = temp.gitRepo("scuttle-cleanup-", { "app.txt": "v0\n" });
    const dbPath = NodePath.join(temp.make("scuttle-cleanup-db-"), "state.sqlite");
    const first = ManagedRuntime.make(makeAppLayer({ dbPath }));
    const worktree = await first.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const { thread } = yield* isolatedAgent(repo);
        db.query(
          "INSERT INTO thread_cleanups (thread_id, project_path, cwd, worktree_path) VALUES (?, ?, ?, ?)",
        ).run(thread.id, repo, thread.cwd, thread.worktreePath!);
        db.query("DELETE FROM threads WHERE id = ?").run(thread.id);
        return thread.worktreePath!;
      }),
    );
    await first.dispose();
    expect(NodeFS.existsSync(worktree)).toBe(true);

    const second = ManagedRuntime.make(makeAppLayer({ dbPath }));
    try {
      await second.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          yield* (yield* ThreadService.ThreadService).cleanupsSettled;
          expect(db.query("SELECT COUNT(*) AS n FROM thread_cleanups").get()).toEqual({ n: 0 });
        }),
      );
      expect(NodeFS.existsSync(worktree)).toBe(false);
    } finally {
      await second.dispose();
    }
  });

  it("keeps a removed agent's worktree that has uncommitted changes", async () => {
    const { repo } = temp.gitRepo("scuttle-cleanup-", { "app.txt": "v0\n" });
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      const worktree = await runtime.runPromise(
        Effect.gen(function* () {
          const { agent, thread } = yield* isolatedAgent(repo);
          NodeFS.writeFileSync(NodePath.join(thread.worktreePath!, "notes.txt"), "unsaved\n");
          yield* (yield* AgentService.AgentService).remove(agent.id);
          yield* (yield* ThreadService.ThreadService).cleanupsSettled;
          return thread.worktreePath!;
        }),
      );
      expect(NodeFS.readFileSync(NodePath.join(worktree, "notes.txt"), "utf8")).toBe("unsaved\n");
    } finally {
      await runtime.dispose();
    }
  });
});
