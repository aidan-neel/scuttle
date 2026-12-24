import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ModelTierService from "../../src/services/ModelTierService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { waitForTaskStatus } from "../support/taskStatus.ts";
import { removeDir } from "../support/removeDir.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;
type AppServices = Layer.Success<AppLayer>;

describe("delegation MCP responses", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;
  const gate = Promise.withResolvers<void>();
  const release = () => gate.resolve();
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  const prompts: Array<string> = [];

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-dmd-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      prompts.push(input.prompt);
      input.emit({
        kind: "activity.started",
        key: "call-1",
        activityKind: "command",
        label: "Ran command",
        activeLabel: "Running command",
        detail: "bun test",
      });
      await gate.promise;
      input.emit({ kind: "assistant.delta", text: "Checking now.\n\nFINAL REPORT: done." });
      return {
        finalText: "FINAL REPORT: done.",
        usage: { inputTokens: 2, outputTokens: 5 },
        turnTotals: { inputTokens: 2, outputTokens: 5, cacheCreationTokens: 7 },
      };
    });
  });

  afterAll(async () => {
    release();
    spy.mockRestore();
    await runtime.dispose();
    removeDir(root);
  });

  it("reports model source, worker location, linked issue state, and a live running status", async () => {
    const result = await runtime.runPromise(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        yield* (yield* ModelTierService.ModelTierService).setEnabled(true);
        const agents = yield* AgentService.AgentService;
        const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
          p.create({ path: makeTempGitRepo(root, "deleg"), name: "deleg" }),
        );
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const issue = yield* agents.createIssue(agent.id, { title: "Polish", actor: "agent" });
        const ctx = {
          threadId: agent.primaryThreadId,
          projectId: project.id,
          agentId: agent.id,
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
        };
        const delegated = yield* Effect.promise(async () =>
          deps.delegateTask(ctx, {
            title: "Polish worker",
            brief: "Do it",
            role: "small",
            issueId: issue.key.toLowerCase(),
          }),
        );
        // The worker's turn starts after delegateTask returns, so wait for its first tool call.
        const running = yield* Effect.promise(async () => {
          for (let attempt = 0; ; attempt++) {
            const status = await deps.getTaskStatus(ctx, {
              delegationId: delegated.delegationId,
            });
            if (status.currentActivity?.includes("bun test") || attempt > 100) return status;
            await Bun.sleep(20);
          }
        });
        release();
        const missing = yield* Effect.promise(() =>
          Promise.resolve(
            deps.delegateTask(ctx, { title: "Bad", brief: "x", issueId: "NOPE-1" }),
          ).catch((err: unknown) => (err instanceof Error ? err.message : String(err))),
        );
        yield* waitForTaskStatus(deps, ctx, delegated.delegationId);
        const read = yield* Effect.promise(async () =>
          deps.readThread(ctx, { threadId: delegated.childThreadId, compact: true }),
        );
        const settled = yield* Effect.promise(async () =>
          deps.getTaskStatus(ctx, { delegationId: delegated.delegationId }),
        );
        const listed = yield* Effect.promise(async () => deps.listThreads(ctx, {}));
        const worktreeList = yield* Effect.promise(async () =>
          deps.dispatchExtension("scuttle_worktree_list", {}, ctx),
        );
        const capabilities = yield* Effect.promise(async () => deps.getCapabilities(ctx, {}));
        return {
          delegated,
          running,
          settled,
          issue,
          missing,
          read: JSON.stringify(read),
          listed: JSON.stringify(listed),
          worktreeList: JSON.stringify(worktreeList),
          capabilities,
        };
      }),
    );
    const { delegated, running, issue } = result;
    const brief = prompts.find((p) => p.includes("You are a delegated")) ?? "";
    expect(brief).toContain("You are a delegated worker for agent");
    expect(brief).toContain("Scuttle moves this issue's state as your task runs");
    expect(delegated.modelSource).toBe("agent-default");
    expect(delegated.warnings?.[0]?.code).toBe("model_fallthrough");
    expect(delegated.warnings?.[0]?.message).toContain('Role "small" has no model tier configured');
    expect(delegated.warnings?.[0]?.message).toContain("Settings → Model stack");
    expect(delegated.worktreePath).toStartWith(NodePath.join(root, "worktrees"));
    expect(delegated.branch).toBeString();
    const linked = { key: issue.key, assignee: "self", link: issue.link! } as const;
    expect(delegated.issue).toEqual({ ...linked, state: "in_progress" });
    expect(running.status).toBe("running");
    expect(running.currentActivity).toBe("Running command: bun test (tool call 1 of this turn)");
    expect(running.worktreePath).toBe(delegated.worktreePath);
    expect(running.summary).toBeNull();
    expect(running.summaryUnavailableReason).toContain("not written any reply text");
    expect(running.telemetry).toMatchObject({
      scope: "running",
      toolCalls: 1,
      lastCallUsage: null,
    });
    expect(running.issue).toEqual({ ...linked, state: "in_progress" });
    expect(running.startedAt).toBe(running.runStartedAt);
    expect(result.settled.issue?.state).toBe("in_review");
    expect(result.missing).toContain("scuttle_issue_list");
    expect(result.read).toContain('"lastCallUsage":{"inputTokens":2,"outputTokens":5');
    expect(result.read).not.toContain('"usage"');
    expect(result.settled.summary).toBe("FINAL REPORT: done.");
    expect(result.settled.telemetry).toMatchObject({ cacheCreationTokens: 7 });
    // The harness reported no cost, so the total has to come from the measured run's estimate.
    const measured = result.settled.telemetry;
    if (measured?.scope !== "latestRun") throw new Error("expected settled run telemetry");
    expect(measured.totalCostUsd).toBeGreaterThan(0);
    expect(measured.totalCostUsd).toBe(measured.costUsd);
    expect(measured.blockedOnParentMs).toBe(0);
    expect(result.read).toContain('"assistantMessage":"FINAL REPORT: done."');
    expect(result.read).not.toContain("Checking now.");
    expect(result.listed).toContain('"title":"Polish worker"');
    expect(result.worktreeList).toContain('"title":"Polish worker"');
    expect(result.capabilities).toMatchObject({
      roleModels: { configured: {} },
    });
    expect(result.capabilities).toHaveProperty("performanceHighlights");
  }, 20_000);
});
