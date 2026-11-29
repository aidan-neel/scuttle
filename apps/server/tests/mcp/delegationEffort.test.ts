import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;

describe("effort on a delegation with no model", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<AppLayer>, Layer.Error<AppLayer>>;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-eff-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({ finalText: "Done." }));
  });

  afterAll(async () => {
    spy.mockRestore();
    await runtime.dispose();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  const delegate = (name: string, from: "agent" | "thread", role?: "small") =>
    runtime.runPromise(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        const agents = yield* AgentService.AgentService;
        const threads = yield* ThreadService.ThreadService;
        const projects = yield* ProjectService.ProjectService;
        const project = yield* projects.create({ path: makeTempGitRepo(root, name), name });
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const plain =
          from === "thread"
            ? yield* threads.createIdle({
                projectId: project.id,
                title: "Plain",
                runtime: "local",
                branch: project.defaultBranch,
                modelSelection: agent.modelSelection,
              })
            : undefined;
        const ctx: McpSessionContext = {
          threadId: plain?.id ?? agent.primaryThreadId,
          projectId: project.id,
          ...(plain ? {} : { agentId: agent.id }),
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
        };
        const result = yield* Effect.promise(async () =>
          deps.delegateTask(ctx, {
            title: "Cheap worker",
            brief: "Do it",
            effort: "low",
            helperModels: "off",
            ...(role ? { role } : {}),
          }),
        );
        const child = yield* threads.getDetail(ThreadId.make(result.childThreadId));
        const status = yield* Effect.promise(async () =>
          deps.getTaskStatus(ctx, { delegationId: result.delegationId }),
        );
        return { result, status, child: child.thread.modelSelection, own: agent.modelSelection };
      }),
    );

  it.each([
    ["agent", undefined],
    ["agent", "small"],
    ["thread", undefined],
    ["thread", "small"],
  ] as const)(
    "runs the worker at the requested effort on the delegator's model (%s, role %s)",
    async (from, role) => {
      const { result, status, child, own } = await delegate(
        `eff-${from}-${role ?? "none"}`,
        from,
        role,
      );
      expect(result).toMatchObject({
        modelSource: "agent-default",
        model: own.model,
        effort: "low",
      });
      expect(child.effort).toBe("low");
      expect(status).toMatchObject({ effort: "low", helperModels: "off" });
      expect(result.helperModels).toBe("off");
      expect(result.warnings?.find((w) => w.code === "model_fallthrough")?.message).toContain(
        role ? `Role "${role}" has no model tier` : "No model or role was given",
      );
    },
    30_000,
  );
});
