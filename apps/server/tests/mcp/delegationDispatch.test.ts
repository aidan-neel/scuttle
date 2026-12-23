import { describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { waitForTaskStatus } from "../support/taskStatus.ts";

describe("delegating from an agent", () => {
  it("isolates the agent, names the worker branch, and relays questions and cancel reasons", async () => {
    const root = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-dd-")),
    );
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => {
      started.resolve();
      await gate.promise;
      return { finalText: "Done." };
    });
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:", dataDir: root, seedCwdProject: false }),
    );
    try {
      const result = await runtime.runPromise(
        Effect.gen(function* () {
          const deps = yield* buildScuttleMcpDeps;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const repo = makeTempGitRepo(root, "dispatch");
          const projects = yield* ProjectService.ProjectService;
          const project = yield* projects.create({ path: repo, name: "dispatch" });
          const agent = yield* agents.create({
            projectId: project.id,
            name: "Isolated",
            runtime: "worktree",
          });
          const primary = (yield* threads.getDetail(agent.primaryThreadId)).thread;
          gitSync(repo, "branch", "release");
          NodeFS.writeFileSync(NodePath.join(repo, "draft.ts"), "export {};\n");
          NodeFS.mkdirSync(NodePath.join(repo, "src"));
          NodeFS.writeFileSync(NodePath.join(repo, "src", "private.ts"), "export {};\n");
          const ctx: McpSessionContext = {
            threadId: agent.primaryThreadId,
            projectId: project.id,
            agentId: agent.id,
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          };
          const delegated = yield* Effect.promise(async () =>
            deps.delegateTask(ctx, {
              title: "Named branch",
              brief: "Cover src/private.ts",
              kind: "pr",
              branch: "release",
              headBranch: "dogfood/named",
            }),
          );
          yield* Effect.promise(() => started.promise);
          const status = yield* Effect.promise(async () =>
            deps.getTaskStatus(ctx, { delegationId: delegated.delegationId }),
          );
          const child = { ...ctx, threadId: delegated.childThreadId };
          const call = (name: string, args: Record<string, unknown>, as: typeof ctx) =>
            Effect.promise(async () => (await deps.dispatchExtension(name, args, as)).result);
          const notAWorker = yield* call("scuttle_ask_parent", { question: "?" }, ctx).pipe(
            Effect.catchDefect((err) => Effect.succeed(String(err))),
          );
          const asked = Effect.runPromise(
            call("scuttle_ask_parent", { question: "Which file?" }, child),
          );
          yield* waitForTaskStatus(deps, ctx, delegated.delegationId, ["waiting_parent"]);
          yield* Effect.promise(async () =>
            deps.cancelTask(ctx, {
              delegationId: delegated.delegationId,
              reason: "Out of scope.",
            }),
          );
          const answer = yield* Effect.promise(() => asked);
          const worker = yield* threads.getDetail(ThreadId.make(delegated.childThreadId));
          return {
            primary,
            status,
            delegated,
            notAWorker,
            answer,
            brief: worker.turns[0]?.userMessage,
          };
        }),
      );
      expect(result.primary.worktreePath).toBeDefined();
      expect(result.primary.cwd).not.toBe(NodePath.join(root, "dispatch"));
      expect(result.delegated.branch).toBe("dogfood/named");
      expect(
        result.status.warnings?.find((w) => w.code === "brief_files_missing")?.message,
      ).toContain("src/private.ts");
      expect(String(result.notAWorker)).toContain("Only a delegated worker");
      expect(result.answer).toMatchObject({ status: "canceled", answer: "Out of scope." });
      expect(result.brief).toContain("## Workspace Boundaries");
      expect(result.brief).toContain("search history from `HEAD` instead");
      expect(result.brief).toContain("a draft if the brief asks for one");
      expect(result.brief).toContain("scuttle_ask_parent");
    } finally {
      gate.resolve();
      spy.mockRestore();
      await runtime.dispose();
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("keeps a worktree agent local when the project cannot hold a worktree", async () => {
    const root = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-nw-")),
    );
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:", dataDir: root, seedCwdProject: false }),
    );
    try {
      const bare = NodePath.join(root, "plain");
      NodeFS.mkdirSync(bare);
      const created = await runtime.runPromise(
        Effect.gen(function* () {
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const projects = yield* ProjectService.ProjectService;
          const paths = [bare, makeTempGitRepo(root, "empty", { withCommit: false })];
          return yield* Effect.forEach(paths, (path) =>
            Effect.gen(function* () {
              const project = yield* projects.create({ path, name: NodePath.basename(path) });
              const agent = yield* agents.create({
                projectId: project.id,
                name: "Fallback",
                runtime: "worktree",
              });
              const primary = (yield* threads.getDetail(agent.primaryThreadId)).thread;
              return { agent: agent.runtime, thread: primary.runtime, cwd: primary.cwd, path };
            }),
          );
        }),
      );
      for (const item of created)
        expect(item).toMatchObject({ agent: "local", thread: "local", cwd: item.path });
    } finally {
      await runtime.dispose();
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});
