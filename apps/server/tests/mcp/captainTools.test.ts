import { describe, expect, it } from "bun:test";
import { CAPTAIN_CORE_TOOL_NAMES, preloadCaptainTools } from "../../src/mcp/captainTools.ts";
import { SCUTTLE_MCP_TOOL_NAMES, SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";

const preloaded = (session: Parameters<typeof preloadCaptainTools>[1]) =>
  preloadCaptainTools(SCUTTLE_MCP_TOOLS, session)
    .filter((tool) => "_meta" in tool)
    .map((tool) => tool.name);

describe("captain tool preloading", () => {
  it("names only tools that exist", () => {
    for (const name of CAPTAIN_CORE_TOOL_NAMES) expect(SCUTTLE_MCP_TOOL_NAMES).toContain(name);
  });

  it("marks the core tools to load up front for an agent's own session", () => {
    expect(preloaded({ agentId: "a" }).sort()).toEqual([...CAPTAIN_CORE_TOOL_NAMES].sort());
    expect(preloadCaptainTools(SCUTTLE_MCP_TOOLS, { agentId: "a" })).toHaveLength(
      SCUTTLE_MCP_TOOLS.length,
    );
  });

  it("leaves a worker's or a plain thread's tools deferred", () => {
    expect(preloaded({ agentId: "a", delegationId: "d" })).toEqual([]);
    expect(preloaded({})).toEqual([]);
  });
});
