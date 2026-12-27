import { describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { waitForTaskStatus } from "../support/taskStatus.ts";
import { removeDir } from "../support/removeDir.ts";

describe("worker questions while the parent turn is running", () => {
  it("surfaces the question in scuttle_task_status and resumes the worker with the parent's answer", async () => {
    const root = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-dq-")),
    );
    const gate = Promise.withResolvers<void>();
    const parentStarted = Promise.withResolvers<void>();
    const parentPrompts: Array<string> = [];
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      if (!input.prompt.includes("You are a delegated")) {
        parentPrompts.push(input.prompt);
        parentStarted.resolve();
      }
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
          const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
            p.create({ path: makeTempGitRepo(root, "ask"), name: "ask" }),
          );
          const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
          const ctx = {
            threadId: agent.primaryThreadId,
            projectId: project.id,
            agentId: agent.id,
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          };
          yield* agents.sendTurn(agent.id, { prompt: "Delegate and wait." });
          yield* Effect.promise(() => parentStarted.promise);
          const delegation = yield* agents.delegateTask(agent.id, {
            role: "small",
            kind: "task",
            title: "Asker",
            brief: "Ask when blocked",
          });
          const asked = Effect.runPromise(
            agents.askParentByDelegation(delegation.id, { question: "Which base branch?" }),
          );
          const call = (name: string, args: Record<string, unknown>, as = ctx) =>
            Effect.promise(async () => (await deps.dispatchExtension(name, args, as)).result);
          const asking = yield* waitForTaskStatus(deps, ctx, delegation.id, ["waiting_parent"]);
          const stranger = yield* call(
            "scuttle_task_answer",
            { delegationId: delegation.id, answer: "main" },
            { ...ctx, threadId: delegation.childThreadId },
          ).pipe(Effect.catchDefect((err) => Effect.succeed(String(err))));
          const resumed = yield* call("scuttle_task_answer", {
            delegationId: delegation.id,
            answer: "Branch from HEAD.",
          });
          const question = yield* Effect.promise(() => asked);
          return { asking, stranger, resumed, question };
        }),
      );
      expect(result.asking).toMatchObject({
        status: "waiting_parent",
        question: { question: "Which base branch?" },
      });
      expect(String(result.stranger)).toContain("Only the thread that delegated");
      expect(result.resumed).toMatchObject({ status: "running" });
      expect(result.question).toMatchObject({ status: "answered", answer: "Branch from HEAD." });
      expect(parentPrompts).toHaveLength(1);
    } finally {
      gate.resolve();
      spy.mockRestore();
      await runtime.dispose();
      removeDir(root);
    }
  }, 20_000);
});
