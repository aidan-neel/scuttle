import * as Schema from "effect/Schema";
import { StackUpdate } from "../services/agent/modelStackEditing.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const Read = Schema.Record(Schema.String, Schema.Never);
export const MODEL_STACK_TOOLS = [
  {
    name: "scuttle_model_stack_get",
    title: "Read model stack settings",
    description:
      "Read the simplified 3-tier model stack (medium, high, ultra) plus saved global, project, and agent (Head) overrides even while disabled, with target names and IDs. Use scuttle_capabilities for available providers, model slugs, efforts, and effective roles here. Primary agent threads only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "scuttle_model_stack_update",
    title: "Update model stack settings",
    description:
      "Only on explicit user request from a primary agent thread (including when the user asks from iOS). Read scuttle_model_stack_get first. The model stack has three tiers: medium (everyday workers, lookups, tests), high (complex coding, debugging, design, architecture), and ultra (maximum intelligence, rarely used unless strictly required). Send change {enabled: boolean} for the global switch or {scope, edit} for one override. Global changes sync automatically across linked environments. Use scuttle_capabilities for selections. setCustom upserts by key. setSeats replaces the full Review panel (2-6 distinct models) or Council (3-4 distinct vendors and models, high effort or higher). clear removes one override, resetScope removes every override there. Edits never toggle the switch.",
    inputSchema: {
      ...Schema.toJsonSchemaDocument(StackUpdate).schema,
      additionalProperties: false,
    },
  },
] satisfies McpToolDefinition[];

const decodeRead = Schema.decodeUnknownSync(Read, { onExcessProperty: "error" });
const decodeUpdate = Schema.decodeUnknownSync(StackUpdate, { onExcessProperty: "error" });

export const decodeStackRequest = (name: string, args: unknown) => {
  if (name === "scuttle_model_stack_update") return decodeUpdate(args);
  decodeRead(args);
  return undefined;
};
