import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { AgentId } from "@scuttle/shared/ids";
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
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { waitForTaskStatus } from "../support/taskStatus.ts";
import { removeDir } from "../support/removeDir.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;

const LOOP1 = "dogfood/scuttle-test-loop1";
const LOOP2 = "dogfood/scuttle-test-loop2";

describe("bot checkout branch", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<AppLayer>, Layer.Error<AppLayer>>;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  const prompts: Array<string> = [];

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-bcb-")));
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
      input.emit({ kind: "session", providerSessionId: "session-1" });
      return { finalText: "done" };
    });
  });

  afterAll(async () => {
    spy.mockRestore();
    await runtime.dispose();
    removeDir(root);
  });

  const botOnLoop1 = (name: string) =>
    Effect.gen(function* () {
      const repo = makeTempGitRepo(root, name);
      gitSync(repo, "switch", "-qc", LOOP1);
      const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
        p.create({ path: repo, name }),
      );
      const agents = yield* AgentService.AgentService;
      const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
      return { repo, project, agent };
    });

  const sendAndSettle = (agentId: AgentId, prompt: string) =>
    Effect.gen(function* () {
      const agents = yield* AgentService.AgentService;
      const threads = yield* ThreadService.ThreadService;
      const turn = yield* agents.sendTurn(agentId, { prompt });
      for (let end = Date.now() + 5_000; Date.now() < end; yield* Effect.sleep(10)) {
        const detail = yield* threads.getDetail(turn.threadId);
        if (detail.thread.status.kind !== "running") break;
      }
      return prompts.at(-1) ?? "";
    });

  it("names the live checkout branch above memories and again in a resumed session after a switch", async () => {
    const result = await runtime.runPromise(
      Effect.gen(function* () {
        const { repo, agent } = yield* botOnLoop1("context");
        const agents = yield* AgentService.AgentService;
        yield* agents.createMemory(agent.id, {
          category: "fact",
          title: "Working branch",
          content: `Work happens on ${LOOP1}.`,
          pinned: true,
        });
        const first = yield* sendAndSettle(agent.id, "What branch are we on?");
        gitSync(repo, "switch", "-qc", LOOP2);
        const second = yield* sendAndSettle(agent.id, "Start a worker.");
        const third = yield* sendAndSettle(agent.id, "Any news?");
        return { first, second, third };
      }),
    );

    expect(result.first).toContain(`Current branch: \`${LOOP1}\``);
    expect(result.first.indexOf("<scuttle_checkout>")).toBeLessThan(
      result.first.indexOf(`Work happens on ${LOOP1}`),
    );
    expect(result.second).toContain(`Current branch: \`${LOOP2}\``);
    expect(result.second).toContain(`pass branch "${LOOP2}" to scuttle_delegate_task`);
    expect(result.second).not.toContain(`Current branch: \`${LOOP1}\``);
    expect(result.third).toEndWith("\n\nAny news?");
    expect(result.third).not.toContain("<scuttle_checkout>");
  }, 20_000);

  it("warns when a delegated branch differs from the current checkout branch", async () => {
    const result = await runtime.runPromise(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        const { repo, project, agent } = yield* botOnLoop1("delegate");
        gitSync(repo, "switch", "-qc", LOOP2);
        const ctx: McpSessionContext = {
          threadId: agent.primaryThreadId,
          projectId: project.id,
          agentId: agent.id,
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
        };
        const delegate = (title: string, branch?: string) =>
          Effect.gen(function* () {
            const delegated = yield* Effect.promise(() =>
              deps.delegateTask(ctx, {
                title,
                brief: "Do it",
                ...(branch === undefined ? {} : { branch }),
              }),
            );
            yield* waitForTaskStatus(deps, ctx, delegated.delegationId);
            return (delegated.warnings ?? []).filter((w) => w.code === "branch_mismatch");
          });
        return {
          stale: yield* delegate("Stale", LOOP1),
          live: yield* delegate("Live", LOOP2),
          omitted: yield* delegate("Omitted"),
        };
      }),
    );

    expect(result.stale).toHaveLength(1);
    expect(result.stale[0]?.message).toContain(`cut from branch "${LOOP1}"`);
    expect(result.stale[0]?.message).toContain(`current checkout branch is "${LOOP2}"`);
    expect(result.live).toEqual([]);
    expect(result.omitted).toEqual([]);
  }, 30_000);
});
