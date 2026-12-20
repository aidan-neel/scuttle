import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler, type ScuttleMcpDeps } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ModelTierService from "../../src/services/ModelTierService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { waitForTaskStatus } from "../support/taskStatus.ts";
import { useSharedApp } from "../support/sharedApp.ts";

const decodeToolResponse = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      isError: Schema.Boolean,
      structuredContent: Schema.Record(Schema.String, Schema.Unknown),
    }),
  }),
);
const decodeDelegated = Schema.decodeUnknownSync(
  Schema.Struct({
    delegationId: Schema.String,
    childThreadId: Schema.String,
    worktreePath: Schema.String,
  }),
);
const decodeTurns = Schema.decodeUnknownSync(
  Schema.Struct({
    turns: Schema.Array(
      Schema.Struct({ activities: Schema.optionalKey(Schema.Array(Schema.Unknown)) }),
    ),
  }),
);

describe("delegation friction fixes", () => {
  const advisorTurns: Array<{ readonly cwd: string; readonly disableAdvisor: string | undefined }> =
    [];
  const app = useSharedApp("scuttle-dfx-", {
    inMemoryDb: true,
    claudeTurn: async (input) => {
      advisorTurns.push({
        cwd: input.cwd,
        disableAdvisor: input.extraEnv?.CLAUDE_CODE_DISABLE_ADVISOR_TOOL,
      });
      return { finalText: "done" };
    },
  });

  it("warns about the delegator's own dirty checkout only, and records issue moves", async () => {
    const result = await app.run(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        yield* (yield* ModelTierService.ModelTierService).setEnabled(true);
        const agents = yield* AgentService.AgentService;
        const repo = makeTempGitRepo(app.root(), "friction");
        // Sorts ahead of main on the same commit, so the warning must not just take the first ref.
        gitSync(repo, "branch", "aaa-same-commit");
        const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
          p.create({ path: repo, name: "friction" }),
        );
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const issue = yield* agents.createIssue(agent.id, {
          title: "Polish",
          state: "backlog",
          actor: "agent",
        });
        const parent = {
          threadId: agent.primaryThreadId,
          projectId: project.id,
          agentId: agent.id,
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
        };
        const settle = (ctx: typeof parent, delegationId: string) =>
          waitForTaskStatus(deps, ctx, delegationId);
        NodeFS.writeFileSync(NodePath.join(repo, "uncommitted.txt"), "wip\n");
        const first = yield* Effect.promise(async () =>
          deps.delegateTask(parent, {
            title: "First",
            brief: "Do it",
            role: "large",
            issueId: issue.key,
          }),
        );
        const firstStatus = yield* settle(parent, first.delegationId);
        const fromCleanWorktree = yield* Effect.promise(async () =>
          deps.delegateTask(
            { ...parent, threadId: first.childThreadId, agentId: undefined },
            { title: "Nested", brief: "Do more" },
          ),
        );
        const nestedStatus = yield* settle(parent, fromCleanWorktree.delegationId);
        yield* Effect.promise(async () =>
          deps.dispatchExtension(
            "scuttle_task_message",
            { delegationId: fromCleanWorktree.delegationId, message: "One more pass" },
            parent,
          ),
        );
        yield* settle(parent, fromCleanWorktree.delegationId);
        const worktreeStatus = yield* Effect.promise(async () =>
          deps.dispatchExtension("scuttle_worktree_status", {}, parent),
        );
        const capabilities = yield* Effect.promise(async () => deps.getCapabilities(parent, {}));
        const activities = yield* agents.listIssueActivities(agent.id, issue.id);
        const listed = JSON.stringify(
          yield* Effect.promise(async () => deps.listThreads(parent, {})),
        );
        return {
          first,
          firstStatus,
          nestedStatus,
          fromCleanWorktree,
          worktreeStatus,
          capabilities,
          activities,
          listed,
          issueKey: issue.key,
          repo,
        };
      }),
    );

    expect(result.listed).toContain(`"issueKey":"${result.issueKey}"`);
    expect(JSON.parse(result.listed).threads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          threadRole: "worker",
          delegationId: result.first.delegationId,
          delegationStatus: expect.any(String),
          agentId: expect.any(String),
        }),
        expect.objectContaining({ threadRole: "agent-primary", agentId: expect.any(String) }),
      ]),
    );
    const dirtyWarning = result.firstStatus.warnings?.find((w) => w.code === "uncommitted_changes");
    expect(dirtyWarning?.message).toContain(`${result.repo} has uncommitted changes`);
    expect(dirtyWarning?.message).toMatch(/starts from main, commit [0-9a-f]{7,} and cannot/);
    expect(result.nestedStatus.warnings?.map((w) => w.code) ?? []).not.toContain(
      "uncommitted_changes",
    );
    expect(result.worktreeStatus).toMatchObject({
      result: {
        delegatedWorktrees: expect.arrayContaining([
          expect.objectContaining({
            delegationId: result.first.delegationId,
            branch: result.first.branch,
          }),
        ]),
      },
    });
    // The large worker keeps the advisor; the routine nested one stays without it across its follow-up.
    expect(
      advisorTurns
        .filter((turn) => turn.cwd === result.first.worktreePath)
        .map((turn) => turn.disableAdvisor),
    ).toEqual([undefined]);
    expect(
      advisorTurns
        .filter((turn) => turn.cwd === result.fromCleanWorktree.worktreePath)
        .map((turn) => turn.disableAdvisor),
    ).toEqual(["1", "1"]);
    expect(result.capabilities).toMatchObject({
      roleModels: { configured: { agent: { source: "agent-profile" } } },
    });
    expect(result.activities.filter((a) => a.kind === "state_changed").map((a) => a.body)).toEqual([
      `Moved from Backlog to In progress when ${result.first.key} started.`,
      `Moved from In progress to In review when ${result.first.key} finished.`,
    ]);
  }, 20_000);

  it("passes helperModels, includeUnavailable, and includeActivities through MCP decoding", async () => {
    advisorTurns.length = 0;
    const capabilityInputs: Array<Parameters<ScuttleMcpDeps["getCapabilities"]>[1]> = [];
    const { deps, projectId, threadId } = await app.run(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        yield* (yield* ModelTierService.ModelTierService).setEnabled(true);
        const agents = yield* AgentService.AgentService;
        const repo = makeTempGitRepo(app.root(), "decoding");
        const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
          p.create({ path: repo, name: "decoding" }),
        );
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        return { deps, projectId: project.id, threadId: agent.primaryThreadId };
      }),
    );
    const registry = makeMcpSessionRegistry();
    const handler = createScuttleMcpHandler({
      registry,
      deps: {
        ...deps,
        getCapabilities: (ctx, input) => {
          capabilityInputs.push(input);
          return deps.getCapabilities(ctx, input);
        },
      },
    });
    const { authorizationHeader } = registry.issueToken({ threadId, projectId });
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const response = await handler(
        new Request("http://scuttle.local/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: authorizationHeader },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
      );
      return decodeToolResponse(await response.json()).result;
    };

    await callTool("scuttle_capabilities", { includeUnavailable: true });
    const worker = decodeDelegated(
      (
        await callTool("scuttle_delegate_task", {
          title: "Quiet",
          brief: "Do it",
          helperModels: "off",
        })
      ).structuredContent,
    );
    await app.run(
      waitForTaskStatus(
        deps,
        { threadId, projectId, createdAt: Date.now(), lastSeenAt: Date.now() },
        worker.delegationId,
      ),
    );
    const read = async (includeActivities: "none" | "summary") =>
      decodeTurns(
        (
          await callTool("scuttle_thread_read", {
            threadId: worker.childThreadId,
            compact: true,
            includeActivities,
          })
        ).structuredContent,
      ).turns[0];
    const rejected = await callTool("scuttle_delegate_task", {
      title: "Bad",
      brief: "Do it",
      helperModels: "on",
    });

    expect(capabilityInputs).toEqual([{ includeUnavailable: true }]);
    expect(
      advisorTurns
        .filter((turn) => turn.cwd === worker.worktreePath)
        .map((turn) => turn.disableAdvisor),
    ).toEqual(["1"]);
    expect(await read("summary")).toHaveProperty("activities");
    expect(await read("none")).not.toHaveProperty("activities");
    expect(rejected.isError).toBe(true);
  }, 20_000);
});
