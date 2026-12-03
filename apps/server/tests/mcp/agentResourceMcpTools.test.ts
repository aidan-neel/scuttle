import { describe, expect, it } from "bun:test";
import { AgentIssue, AgentMemory } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AGENT_RESOURCE_MCP_TOOL_NAMES } from "../../src/mcp/agentResourceMcpTools.ts";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { apiRequest } from "../support/appRun.ts";
import { useSharedApp } from "../support/sharedApp.ts";

const Issue = Schema.decodeUnknownSync(AgentIssue);
const IssueList = Schema.decodeUnknownSync(
  Schema.Struct({ total: Schema.Number, issues: Schema.Array(AgentIssue) }),
);
const MemoryList = Schema.decodeUnknownSync(
  Schema.Struct({ total: Schema.Number, memories: Schema.Array(AgentMemory) }),
);

describe("agent issue and memory MCP tools", () => {
  const app = useSharedApp("scuttle-arm-", { inMemoryDb: true });
  const { run } = app;

  const setup = () =>
    run(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        const { project, agent } = yield* app.newProjectAgent("acme-");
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

    const response = await run(apiRequest("GET", `/api/agents/${agent.id}/issues`));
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
