import type { McpToolDefinition } from "./mcpToolDefs.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

export const CAPTAIN_CORE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "scuttle_delegate_task",
  "scuttle_task_wait",
  "scuttle_task_status",
  "scuttle_task_answer",
  "scuttle_task_message",
  "scuttle_memory_list",
  "scuttle_memory_save",
  "scuttle_issue_list",
  "scuttle_issue_create",
  "scuttle_issue_update",
]);

// Claude Code defers MCP tools behind its tool search unless a tool opts out through this key.
export const preloadCaptainTools = (
  tools: ReadonlyArray<McpToolDefinition>,
  session: Pick<McpSessionContext, "agentId" | "delegationId">,
) =>
  session.agentId === undefined || session.delegationId !== undefined
    ? tools
    : tools.map((tool) =>
        CAPTAIN_CORE_TOOL_NAMES.has(tool.name)
          ? { ...tool, _meta: { "anthropic/alwaysLoad": true } }
          : tool,
      );
