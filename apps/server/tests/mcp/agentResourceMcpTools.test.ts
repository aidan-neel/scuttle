import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AgentIssue, AgentMemory } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { AGENT_RESOURCE_MCP_TOOL_NAMES } from "../../src/mcp/agentResourceMcpTools.ts";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;
type AppServices = Layer.Success<AppLayer>;

const Issue = Schema.decodeUnknownSync(AgentIssue);
const IssueList = Schema.decodeUnknownSync(
  Schema.Struct({ total: Schema.Number, issues: Schema.Array(AgentIssue) }),
);
const MemoryList = Schema.decodeUnknownSync(
  Schema.Struct({ total: Schema.Number, memories: Schema.Array(AgentMemory) }),
);

describe("agent issue and memory MCP tools", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;
  const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-arm-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
  });

  afterAll(async () => {
    await runtime.dispose();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  let repoCount = 0;
  const setup = () =>
    run(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
          p.create({ path: makeTempGitRepo(root, `acme-${(repoCount += 1)}`) }),
        );
        const agent = (yield* Effect.flatMap(AgentService.AgentService, (a) => a.list())).find(
          (a) => a.projectId === project.id,
        )!;
        const call = async (name: string, args: Record<string, unknown>, threadId?: string) => {
          const ctx = {
            threadId: threadId ?? agent.primaryThreadId,
            projectId: project.id,
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          };
          const r = await deps.dispatchExtension(name, args, ctx);
          expect(r.handled).toBe(true);
          return r.result;
        };
        return { agent, call };
      }),
    );

  it("registers every issue and memory tool with the MCP server", () => {
    expect(AGENT_RESOURCE_MCP_TOOL_NAMES).toEqual([
      "scuttle_issue_list",
      "scuttle_issue_create",
      "scuttle_issue_update",
      "scuttle_memory_list",
      "scuttle_memory_save",
      "scuttle_memory_delete",
    ]);
    expect(SCUTTLE_MCP_TOOL_NAMES).toEqual(expect.arrayContaining(AGENT_RESOURCE_MCP_TOOL_NAMES));
  });

  it("creates, updates, and lists issues with a ready scuttle-issue link as the agent", async () => {
    const { agent, call } = await setup();
    const created = Issue(
      await call("scuttle_issue_create", {
        title: "Tighten empty state",
        priority: "high",
        assignee: "self",
      }),
    );
    expect(created.link).toBe(`[${created.key}](scuttle-issue://${created.id})`);
    expect(created.createdBy).toBe("agent");
    expect(created.assignee).toEqual({ kind: "agent", agentId: agent.id });

    const updated = await call("scuttle_issue_update", {
      issue: created.key.toLowerCase(),
      state: "needs_you",
      assignee: "user",
      comment: "Need a copy decision.",
    });
    expect(updated).toMatchObject({ state: "needs_you", link: created.link });
    expect(updated).toMatchObject({
      comment: { id: expect.any(String), body: "Need a copy decision." },
    });
    expect(Issue(updated).assignee).toEqual({ kind: "user" });
    expect(updated).toMatchObject({ commentCount: 1 });
    expect(
      await call("scuttle_issue_update", { issue: created.key, comment: "Still waiting." }),
    ).toMatchObject({ comment: { body: "Still waiting." }, commentCount: 2 });
    expect(
      await call("scuttle_issue_update", { issue: created.key, priority: "low" }),
    ).toMatchObject({ commentCount: 2 });

    const listed = IssueList(await call("scuttle_issue_list", { state: "needs_you" }));
    expect(listed.issues.map((i) => i.link)).toEqual([created.link]);
    expect(listed.issues[0]?.commentCount).toBe(2);
    const workspace = IssueList(await call("scuttle_issue_list", { scope: "workspace" }));
    expect(workspace.total).toBeGreaterThanOrEqual(1);
    expect(await call("scuttle_issue_list", {})).toMatchObject({
      scope: "agent",
      agentId: agent.id,
    });
    const wide = await call("scuttle_issue_list", { scope: "workspace" });
    expect(wide).toMatchObject({ scope: "workspace" });
    expect(wide).not.toHaveProperty("agentId");

    const request = new Request(`http://localhost/api/agents/${agent.id}/issues`);
    const response = await run(handleApiRequest(request, new URL(request.url)));
    const rest = Schema.decodeUnknownSync(Schema.Array(AgentIssue))(await response?.json());
    expect(rest.find((i) => i.id === created.id)?.link).toBe(created.link);
  });

  it("rejects an update for an issue key the agent does not own", async () => {
    const { call } = await setup();
    await expect(call("scuttle_issue_update", { issue: "NOPE-9", state: "done" })).rejects.toThrow(
      /scuttle_issue_list/,
    );
  });

  it("saves, searches, and deletes memories as agent-sourced", async () => {
    const { call } = await setup();
    const saved = Schema.decodeUnknownSync(AgentMemory)(
      await call("scuttle_memory_save", {
        category: "convention",
        title: "Biome over ESLint",
        content: "Run bun run fmt before commits.",
      }),
    );
    expect(saved.source).toBe("agent");
    const found = MemoryList(await call("scuttle_memory_list", { query: "Biome" }));
    expect(found.memories.find((m) => m.id === saved.id)?.hitCount).toBe(1);
    const again = MemoryList(await call("scuttle_memory_list", { query: "Biome" }));
    expect(again.memories.find((m) => m.id === saved.id)?.hitCount).toBe(2);
    expect(await call("scuttle_memory_delete", { memoryId: saved.id })).toEqual({
      deleted: true,
      memoryId: saved.id,
    });
    const after = MemoryList(await call("scuttle_memory_list", {}));
    expect(after.memories.map((m) => m.id)).not.toContain(saved.id);
  });

  it("explains that the tools need an agent thread when the caller has none", async () => {
    const { call } = await setup();
    await expect(call("scuttle_memory_list", {}, "thread-without-agent")).rejects.toThrow(
      /needs a Scuttle agent thread/,
    );
  });
});
