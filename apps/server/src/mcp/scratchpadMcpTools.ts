import { SCRATCHPAD_MAX_CHARS, WriteScratchpadInput } from "@scuttle/contracts";
import { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as AgentService from "../services/AgentService.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

export const SCRATCHPAD_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_scratchpad_read",
    title: "Read Scratchpad",
    description:
      "Read this Bot's working scratchpad: living notes on the current goal, open threads of work, file paths, and next steps. Scuttle shows it to you at the start of every fresh context, so read it only when you need the latest copy mid-session.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "scuttle_scratchpad_write",
    title: "Write Scratchpad",
    description: `Update this Bot's working scratchpad, which survives context resets. Keep it short and current: the goal, what is in flight, exact file paths, blockers, and next steps. Durable facts and decisions belong in scuttle_memory_save instead. mode "replace" (default) rewrites the pad; "append" adds a line and drops the oldest lines past ${SCRATCHPAD_MAX_CHARS.toLocaleString("en-US")} characters.`,
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", maxLength: SCRATCHPAD_MAX_CHARS },
        mode: { type: "string", enum: ["replace", "append"], default: "replace" },
      },
      required: ["content"],
    },
  },
];

export const SCRATCHPAD_MCP_TOOL_NAMES: ReadonlySet<string> = new Set(
  SCRATCHPAD_MCP_TOOLS.map((tool) => tool.name),
);

export const dispatchScratchpadMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  context: { readonly agentId: string | null; readonly threadId: string },
  agents: AgentService.AgentService["Service"],
): Promise<unknown> => {
  if (context.agentId === null) {
    throw new Error(
      `${name} needs a Scuttle Bot thread. This thread belongs to no Bot; open the Bot's own thread or one of its delegated workers.`,
    );
  }
  const agentId = AgentId.make(context.agentId);
  if (name === "scuttle_scratchpad_read") return Effect.runPromise(agents.readScratchpad(agentId));
  if (name === "scuttle_scratchpad_write") {
    const input = Schema.decodeUnknownSync(WriteScratchpadInput)(args);
    return Effect.runPromise(
      agents.writeScratchpad(agentId, input, ThreadId.make(context.threadId)),
    );
  }
  throw new Error(`Unknown scratchpad MCP tool: ${name}`);
};
