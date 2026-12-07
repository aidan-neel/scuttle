import { describe, expect, it } from "bun:test";
import {
  BROWSER_CORE_TOOL_NAMES,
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

  it("loads the delegation, crew, and browser tools up front for a delegated worker", () => {
    const tools = [
      "scuttle_delegate_task",
      "scuttle_peer_message",
      "scuttle_task_status",
      "scuttle_team_list",
      ...BROWSER_CORE_TOOL_NAMES,
    ].sort();
    expect(preloaded({ agentId: "a", delegationId: "d" }).sort()).toEqual(tools);
    expect(preloaded({ delegationId: "d" }).sort()).toEqual(tools);
    for (const tool of tools) expect(CAPTAIN_CORE_TOOL_NAMES).toContain(tool);
  });

  it.each([
    ["bot captain", { agentId: "a" }],
    ["delegated worker", { agentId: "a", delegationId: "d" }],
  ])("preloads the everyday browser tools for a %s", (_name, session) => {
    const names = preloaded(session);
    for (const tool of [
      "scuttle_preview_open",
      "scuttle_preview_status",
      "scuttle_preview_navigate",
      "scuttle_preview_snapshot",
      "scuttle_preview_click",
      "scuttle_preview_fill",
      "scuttle_preview_scroll",
      "scuttle_preview_press_key",
      "scuttle_preview_close",
    ])
      expect(names).toContain(tool);
  });

  it("leaves a plain thread's tools deferred", () => {
    expect(preloaded({})).toEqual([]);
  });
});
