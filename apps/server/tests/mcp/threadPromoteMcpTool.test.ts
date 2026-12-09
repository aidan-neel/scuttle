import { describe, expect, it } from "bun:test";
import type { PromoteThreadToAgentInput, PromoteThreadToAgentResult } from "@scuttle/contracts";
import { AgentId, AgentMemoryId, ProjectId } from "@scuttle/shared/ids";
import { listSessionTools } from "../../src/mcp/sessionTools.ts";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { dispatchThreadOrchestrationMcpTool } from "../../src/mcp/threadOrchestrationMcpTools.ts";
import { MODEL, makeOrchestrationHarness, session } from "../support/threadOrchestrationHarness.ts";

const NOW = "2026-01-01T00:00:00.000Z";

const result = (threadId: string): PromoteThreadToAgentResult => ({
  agent: {
    id: AgentId.make("agent-1"),
    projectId: ProjectId.make("project-1"),
    projectName: "widgets",
    projectPath: "/repo",
    name: "Parser Lead",
    purpose: "Owns the parser",
    primaryThreadId: threadId as never,
    runtime: "local",
    modelSelection: MODEL,
    modelStack: {},
    instructionsMd: "",
    pinned: false,
    needsAttention: false,
    createdAt: NOW,
    updatedAt: NOW,
  },
  seededMemories: [
    {
      id: AgentMemoryId.make("mem-1"),
      agentId: AgentId.make("agent-1"),
      category: "context",
      title: "Origin thread goal",
      content: "Goal",
      pinned: true,
      source: "agent",
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
  seedSource: "fallback",
});

describe("scuttle_thread_promote_to_agent", () => {
  it("is cataloged but not listed up front, so agents find it with scuttle_tool_search", () => {
    expect(SCUTTLE_MCP_TOOLS.map((t) => t.name)).toContain("scuttle_thread_promote_to_agent");
    const listed = listSessionTools(SCUTTLE_MCP_TOOLS, { agentId: "agent-1" }).map((t) => t.name);
    expect(listed).not.toContain("scuttle_thread_promote_to_agent");
  });

  it("promotes another thread and returns the Bot's link and seeded memories", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("target", { title: "Parser work" });
    const calls: Array<{ threadId: string; input: PromoteThreadToAgentInput }> = [];
    const deps = {
      ...harness.deps,
      promoteThread: async (threadId: string, input: PromoteThreadToAgentInput) => {
        calls.push({ threadId, input });
        return result(threadId);
      },
    };

    const out = (await dispatchThreadOrchestrationMcpTool(
      "scuttle_thread_promote_to_agent",
      { threadId: "target", name: "Parser Lead", seedFromHistory: true },
      session,
      deps as never,
    )) as Record<string, unknown>;

    expect(calls).toEqual([
      { threadId: "target", input: { name: "Parser Lead", seedFromHistory: true } },
    ]);
    expect(out).toMatchObject({
      agentId: "agent-1",
      threadId: "target",
      seedSource: "fallback",
      seededMemories: [{ memoryId: "mem-1", title: "Origin thread goal", pinned: true }],
    });
    expect(String(out.link)).toContain("Parser Lead");
  });

  it("refuses to promote the calling thread mid-turn and unknown threads", async () => {
    const harness = makeOrchestrationHarness();
    const run = (threadId: string) =>
      dispatchThreadOrchestrationMcpTool(
        "scuttle_thread_promote_to_agent",
        { threadId },
        session,
        harness.deps,
      );

    await expect(run(session.threadId)).rejects.toThrow("another thread");
    await expect(run("missing")).rejects.toThrow("was not found");
  });

  it("rejects a name over 120 characters before promoting", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("target", { title: "Parser work" });

    await expect(
      dispatchThreadOrchestrationMcpTool(
        "scuttle_thread_promote_to_agent",
        { threadId: "target", name: "x".repeat(121) },
        session,
        harness.deps,
      ),
    ).rejects.toThrow();
  });
});
