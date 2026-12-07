import {
  IsoTimestamp,
  type OrganizeThreadInput,
  resolveSnoozePreset,
  SNOOZE_PRESETS,
  type Thread,
  ThreadOrganizeSimpleAction,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import type * as ThreadTriage from "../services/threadTriage.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const OrganizeArgs = Schema.Struct({
  threadId: Schema.optionalKey(Schema.String.check(Schema.isPattern(/\S/))),
  action: Schema.Union([ThreadOrganizeSimpleAction, Schema.Literal("snooze")]),
  snoozedUntil: Schema.optionalKey(IsoTimestamp),
  preset: Schema.optionalKey(Schema.Literals(SNOOZE_PRESETS)),
  wakeMessage: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8_000))),
});

export const THREAD_TRIAGE_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_thread_organize",
    title: "Organize Thread",
    description:
      "Pin, snooze, settle, archive, or mark a thread read or unread in the user's sidebar. Omit `threadId` for this thread. `snooze` hides the thread until `snoozedUntil` (ISO 8601) or a `preset` (1h, 3h, tomorrow, next_week at 9am), then brings it back marked unread; with `wakeMessage`, the thread also starts a turn with that message when it wakes. Pinned threads sit at the top; archived and snoozed threads leave the active list. Pinning clears a snooze, an archive, and a settle.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string", minLength: 1 },
        action: {
          type: "string",
          enum: [...ThreadOrganizeSimpleAction.literals, "snooze"],
        },
        snoozedUntil: { type: "string", description: "ISO 8601 wake time, in the future." },
        preset: { type: "string", enum: [...SNOOZE_PRESETS] },
        wakeMessage: {
          type: "string",
          maxLength: 8_000,
          description: "Optional message the thread receives when its snooze ends.",
        },
      },
      required: ["action"],
    },
  },
];

export const THREAD_TRIAGE_MCP_TOOL_NAMES = THREAD_TRIAGE_MCP_TOOLS.map((tool) => tool.name);

const toOrganizeInput = (args: typeof OrganizeArgs.Type, now: Date): OrganizeThreadInput => {
  if (args.action !== "snooze") return { action: args.action };

  const until =
    args.snoozedUntil ??
    (args.preset === undefined ? undefined : resolveSnoozePreset(args.preset, now).toISOString());
  if (until === undefined) {
    throw new Error("`snooze` needs `snoozedUntil` (ISO 8601) or a `preset`.");
  }
  return {
    action: "snooze",
    snoozedUntil: until,
    ...(args.wakeMessage === undefined ? {} : { wakeMessage: args.wakeMessage }),
  };
};

const describeTriage = (thread: Thread) => ({
  threadId: thread.id,
  title: thread.title,
  link: formatThreadLink(thread.title, thread.id),
  pinnedAt: thread.pinnedAt ?? null,
  snoozedUntil: thread.snoozedUntil ?? null,
  archivedAt: thread.archivedAt ?? null,
  unreadAt: thread.unreadAt ?? null,
  settledAt: thread.settledAt ?? null,
});

export const dispatchThreadTriageMcpTool = async (
  _name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  triage: Pick<ThreadTriage.ThreadTriageShape, "organize">,
  now: () => Date = () => new Date(),
): Promise<unknown> => {
  const decoded = Schema.decodeUnknownSync(OrganizeArgs)(args);
  const input = toOrganizeInput(decoded, now());
  const threadId = ThreadId.make(decoded.threadId ?? session.threadId);
  const thread = await Effect.runPromise(triage.organize(threadId, input));
  return { action: input.action, ...describeTriage(thread) };
};
