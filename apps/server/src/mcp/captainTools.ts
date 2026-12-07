import type { McpToolDefinition } from "./mcpToolDefs.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

export const BROWSER_CORE_TOOL_NAMES = [
  "scuttle_preview_open",
  "scuttle_preview_status",
  "scuttle_preview_navigate",
  "scuttle_preview_snapshot",
  "scuttle_preview_click",
  "scuttle_preview_fill",
  "scuttle_preview_scroll",
  "scuttle_preview_press_key",
  "scuttle_preview_close",
] as const;

export const CAPTAIN_CORE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "scuttle_delegate_task",
  "scuttle_task_status",
  "scuttle_task_answer",
  "scuttle_task_message",
  "scuttle_task_steer",
  "scuttle_memory_list",
  "scuttle_memory_save",
  "scuttle_scratchpad_write",
  "scuttle_issue_list",
  "scuttle_issue_create",
  "scuttle_issue_update",
  "scuttle_send_image",
  "scuttle_team_list",
  "scuttle_peer_message",
  ...BROWSER_CORE_TOOL_NAMES,
]);

export const WORKER_CORE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "scuttle_delegate_task",
  "scuttle_task_status",
  "scuttle_team_list",
  "scuttle_peer_message",
  ...BROWSER_CORE_TOOL_NAMES,
]);

const coreToolNames = (session: Pick<McpSessionContext, "agentId" | "delegationId">) => {
  if (session.delegationId !== undefined) return WORKER_CORE_TOOL_NAMES;
  return session.agentId !== undefined ? CAPTAIN_CORE_TOOL_NAMES : new Set<string>();
};

// Claude Code defers MCP tools behind its tool search unless a tool opts out through this key.
export const preloadCoreTools = (
  tools: ReadonlyArray<McpToolDefinition>,
  session: Pick<McpSessionContext, "agentId" | "delegationId">,
) => {
  const core = coreToolNames(session);
  return tools.map((tool) =>
    core.has(tool.name) ? { ...tool, _meta: { "anthropic/alwaysLoad": true } } : tool,
  );
};
