import { describe, expect, it } from "bun:test";
import {
  CAPTAIN_CORE_TOOL_NAMES,
  preloadCoreTools,
  WORKER_CORE_TOOL_NAMES,
} from "../../src/mcp/captainTools.ts";
import { SCUTTLE_MCP_TOOL_NAMES, SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";

const preloaded = (session: Parameters<typeof preloadCoreTools>[1]) =>
  preloadCoreTools(SCUTTLE_MCP_TOOLS, session)
    .filter((tool) => "_meta" in tool)
    .map((tool) => tool.name);

describe("captain tool preloading", () => {
  it("names only tools that exist", () => {
    for (const name of [...CAPTAIN_CORE_TOOL_NAMES, ...WORKER_CORE_TOOL_NAMES])
      expect(SCUTTLE_MCP_TOOL_NAMES).toContain(name);
  });

  it("marks the core tools to load up front for an agent's own session", () => {
    expect(preloaded({ agentId: "a" }).sort()).toEqual([...CAPTAIN_CORE_TOOL_NAMES].sort());
    expect(preloadCoreTools(SCUTTLE_MCP_TOOLS, { agentId: "a" })).toHaveLength(
      SCUTTLE_MCP_TOOLS.length,
    );
  });

  it("loads the delegation and crew tools up front for a delegated worker", () => {
    const tools = [
      "scuttle_delegate_task",
      "scuttle_peer_message",
      "scuttle_task_status",
      "scuttle_team_list",
    ];
    expect(preloaded({ agentId: "a", delegationId: "d" }).sort()).toEqual(tools);
    expect(preloaded({ delegationId: "d" }).sort()).toEqual(tools);
    for (const tool of tools) expect(CAPTAIN_CORE_TOOL_NAMES).toContain(tool);
  });

  it("leaves a plain thread's tools deferred", () => {
    expect(preloaded({})).toEqual([]);
  });
});
