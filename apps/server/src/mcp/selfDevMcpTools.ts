import { SelfDevScope } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SelfDevelopmentService } from "../services/SelfDevelopmentService.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";
import { obj } from "./toolSchema.ts";

export const SELF_DEV_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_self_dev_status",
    title: "Live self-development status",
    description: "Inspect live builds and whether this thread can apply its checkout.",
    inputSchema: obj({}, []),
  },
  {
    name: "scuttle_self_dev_apply",
    title: "Apply live Scuttle changes",
    description:
      "Build this thread's trusted checkout, swap web assets and verify the staged backend before restart. Auto detects changed layers.",
    inputSchema: obj(
      { scope: { type: "string", enum: SelfDevScope.literals, default: "auto" } },
      [],
    ),
  },
  {
    name: "scuttle_self_dev_revert",
    title: "Revert live Scuttle changes",
    description:
      "Restore baseline web assets and remove the backend override without changing Git.",
    inputSchema: obj({}, []),
  },
];
export const SELF_DEV_MCP_TOOL_NAMES = SELF_DEV_MCP_TOOLS.map((tool) => tool.name);
const decode = Schema.decodeUnknownSync(
  Schema.Struct({ scope: Schema.optionalKey(SelfDevScope) }),
  { onExcessProperty: "error" },
);

export const dispatchSelfDevMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  service: SelfDevelopmentService["Service"],
) => {
  const threadId = ThreadId.make(session.threadId);
  switch (name) {
    case "scuttle_self_dev_status": {
      const status = await Effect.runPromise(service.getStatus());
      if (!status.settings.enabled)
        throw new Error("Live self-development is disabled in Developer settings.");
      return { status, eligible: await Effect.runPromise(service.eligible(threadId)) };
    }
    case "scuttle_self_dev_apply":
      return Effect.runPromise(service.apply({ threadId, ...decode(args) }));
    case "scuttle_self_dev_revert":
      return Effect.runPromise(service.revert(threadId));
    default:
      throw new Error("Unknown self-development tool.");
  }
};
