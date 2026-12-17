import type { Database } from "bun:sqlite";
import { GLOBAL_AGENT_CONTEXT_MAX_CHARS, UpdateGlobalAgentContextInput } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type * as EventBus from "../services/EventBus.ts";
import { readAgentById } from "../services/agent/agentStore.ts";
import {
  readGlobalAgentContext,
  writeGlobalAgentContext,
} from "../services/agent/globalAgentContextStore.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

export const GLOBAL_CONTEXT_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_global_context_read",
    title: "Read Global Agent Context",
    description:
      "Read the shared global Scuttle agent context file (Markdown) that opted-in agents receive in their turns. Global Scuttle Context is enabled by default; pass useGlobalContext: false when creating or updating an agent to opt it out. Returns content, updatedAt, and enabledForThisAgent.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "scuttle_global_context_write",
    title: "Write Global Agent Context",
    description: `Update the shared global Scuttle agent context file (Markdown). mode "replace" (default) rewrites it; "append" adds a line and keeps the newest content past ${GLOBAL_AGENT_CONTEXT_MAX_CHARS.toLocaleString("en-US")} characters. Agents with Global Scuttle Context enabled (the default) see changes on their next turn; agents opted out with useGlobalContext: false skip it.`,
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", maxLength: GLOBAL_AGENT_CONTEXT_MAX_CHARS },
        mode: { type: "string", enum: ["replace", "append"], default: "replace" },
      },
      required: ["content"],
    },
  },
];

export const GLOBAL_CONTEXT_MCP_TOOL_NAMES = GLOBAL_CONTEXT_MCP_TOOLS.map((tool) => tool.name);

const decodeWriteInput = Schema.decodeUnknownSync(UpdateGlobalAgentContextInput);

export const dispatchGlobalContextMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  context: {
    readonly db: Database;
    readonly eventBus: EventBus.EventBus["Service"];
    readonly agentId: string | null;
  },
): Promise<unknown> => {
  const { db, eventBus, agentId } = context;
  const agent = agentId === null ? null : readAgentById(db, agentId);
  const enabledForThisAgent = agent !== null && agent.useGlobalContext !== false;

  switch (name) {
    case "scuttle_global_context_read":
      return { ...readGlobalAgentContext(db), enabledForThisAgent };
    case "scuttle_global_context_write": {
      const input = decodeWriteInput(args);
      const result = writeGlobalAgentContext(db, input);
      eventBus.publishSync({ kind: "globalAgentContext.updated", context: result });
      return { ...result, enabledForThisAgent };
    }
    default:
      throw new Error(`Unknown global agent context MCP tool: ${name}`);
  }
};
