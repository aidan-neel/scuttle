import type { Database } from "bun:sqlite";
import type { Agent, GlobalAgentContext } from "@scuttle/contracts";
import { readGlobalAgentContext } from "./globalAgentContextStore.ts";

export const formatGlobalAgentContext = (db: Database, agent: Agent): string => {
  if (agent.useGlobalContext === false) return "";
  const context: GlobalAgentContext = readGlobalAgentContext(db);
  const content = context.content.trim();
  if (content.length === 0) return "";

  return [
    "<scuttle_global_context>",
    "Shared context enabled for this agent (readable/writable via scuttle_global_context_read and scuttle_global_context_write):",
    content,
    "</scuttle_global_context>",
  ].join("\n");
};
