import * as Schema from "effect/Schema";
import { AgentProfile } from "../services/agent/agentAuthoring.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

export const AGENT_CREATE_TOOL = {
  name: "scuttle_agent_create",
  title: "Create an agent",
  description:
    "Only on the user's request, create an idle agent. Defaults to your current project; call scuttle_project_list to pick another `projectId`, or pass `scratch: true` for No project. Global Scuttle Context is enabled by default so the shared global agent context file is injected into its turns; pass `useGlobalContext: false` to opt out. Pass optional `environmentId` for a linked machine from scuttle_environment_links (`null` for this machine); omitted, it follows the target project. Use your primary thread. Write durable instructionsMd specific to its job, checks, limits and deliverable. Defaults to local runtime and your model. For another model use scuttle_capabilities. Return the link and report the actual runtime.",
  inputSchema: { ...Schema.toJsonSchemaDocument(AgentProfile).schema, additionalProperties: false },
} satisfies McpToolDefinition;

export const decodeAgentProfile = Schema.decodeUnknownSync(AgentProfile, {
  onExcessProperty: "error",
});
