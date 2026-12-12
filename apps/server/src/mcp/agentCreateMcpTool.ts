import * as Schema from "effect/Schema";
import { AgentProfile } from "../services/agent/agentAuthoring.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

export const AGENT_CREATE_TOOL = {
  name: "scuttle_agent_create",
  title: "Create a persistent Scuttle agent (Bot)",
  description:
    "Only on the user's request, create an idle agent in your project on your machine. Use your primary thread. Write durable instructionsMd specific to its job, checks, limits and deliverable. Defaults to local runtime and your model. For another model use scuttle_capabilities. Return the link and report the actual runtime.",
  inputSchema: { ...Schema.toJsonSchemaDocument(AgentProfile).schema, additionalProperties: false },
} satisfies McpToolDefinition;

export const decodeAgentProfile = Schema.decodeUnknownSync(AgentProfile, {
  onExcessProperty: "error",
});
