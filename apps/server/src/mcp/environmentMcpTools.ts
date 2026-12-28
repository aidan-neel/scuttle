import {
  MoveEnvironmentInput,
  type EnvironmentList,
  environmentLabel,
  type MoveThreadEnvironmentResult,
  type QueueEnvironmentMoveInput,
  type QueueEnvironmentMoveResult,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const MAX_MESSAGE_CHARS = 120_000;

const HandoffArgs = Schema.Struct({
  threadId: Schema.optionalKey(Schema.String.check(Schema.isPattern(/\S/))),
  message: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(MAX_MESSAGE_CHARS)),
  ),
  ...MoveEnvironmentInput.fields,
});

export interface EnvironmentMcpDeps {
  readonly listEnvironments: () => Promise<EnvironmentList>;
  readonly moveThread: (
    threadId: ThreadId,
    input: MoveEnvironmentInput,
  ) => Promise<MoveThreadEnvironmentResult>;
  /** Moves a thread once its running turn ends. */
  readonly queueMove: (
    threadId: ThreadId,
    input: QueueEnvironmentMoveInput,
  ) => Promise<QueueEnvironmentMoveResult>;
  /** Sets the message a thread's own queued move carries, or drops it. Replaces the earlier one. */
  readonly setMoveMessage: (threadId: ThreadId, message: string | undefined) => Promise<void>;
}

export const ENVIRONMENT_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_environment_links",
    title: "List Linked Environments",
    description:
      "List the machines linked to the user's Scuttle Connect account and the SSH hosts added in Settings, and whether each is online now, with its hostname, OS, and Scuttle version. An `idle` SSH host connects when you use it, which can take a minute or two. Pass an `environmentId` to scuttle_thread_handoff to move a thread there. A machine the user has not linked does not appear; they link one with `scuttle pair`.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "scuttle_thread_handoff",
    title: "Hand Off Thread to Environment",
    description:
      "Move a thread to a linked machine, or back to this one with `targetEnvironmentId: null`. Scuttle writes a handoff summary of the conversation, binds the thread to the target, and its next turn runs there. `targetCwd` names the folder on the target (absolute or ~/ path); omitted, the project's folder is used. Files and uncommitted changes don't move, so push or copy them first. Omit `threadId` to move your own thread when the user asks, for example because they are leaving this machine: it returns `state: queued`, the move happens when your turn ends, and `message` then starts your next turn there. Call it again before then to change the move or its `message`; the last call counts. Tell the user the `link` and end your turn. Another thread must not be in a turn. Workers keep running where they are and report to the thread on the target.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string", minLength: 1, description: "Defaults to your own thread." },
        message: {
          type: "string",
          minLength: 1,
          maxLength: MAX_MESSAGE_CHARS,
          description:
            "Only for your own thread: what is left to do. Omitted, the thread waits there for the user.",
        },
        targetEnvironmentId: {
          type: ["string", "null"],
          description: "An environmentId from scuttle_environment_links, or null for this machine.",
        },
        targetProjectId: {
          type: "string",
          minLength: 1,
          description: "Project on the target machine. Takes precedence over targetCwd.",
        },
        discardRemoteWork: {
          type: "boolean",
          description:
            "Use the saved summary without contacting the source machine. Only when the user explicitly chooses to leave its latest work behind.",
        },
        finishMove: {
          type: "boolean",
          description: "Finish a previous move that has no remote thread yet.",
        },
        targetCwd: { type: "string", minLength: 1, maxLength: 1024 },
      },
      required: ["targetEnvironmentId"],
    },
  },
];

export const ENVIRONMENT_MCP_TOOL_NAMES = ENVIRONMENT_MCP_TOOLS.map((tool) => tool.name);

const listLinks = async (deps: EnvironmentMcpDeps) => {
  const { environments } = await deps.listEnvironments();
  return {
    environments: environments.map((environment) => ({
      environmentId: environment.id,
      name: environment.name,
      hostname: environment.hostname,
      os: environment.os,
      arch: environment.arch,
      scuttleVersion: environment.scuttleVersion,
      status: environment.status,
      localServer: environment.localServer,
      lastSeenAt: environment.lastSeenAt,
    })),
  };
};

const describeMove = ({ thread, handoff: record }: MoveThreadEnvironmentResult) => {
  const remoteId = thread.remoteThreadId;

  return {
    threadId: thread.id,
    ...(remoteId ? { remoteThreadId: remoteId } : {}),
    link: formatThreadLink(
      thread.title,
      remoteId ?? thread.id,
      remoteId ? thread.environment?.id : null,
    ),
    from: environmentLabel(record.from),
    to: environmentLabel(record.to),
    fromCwd: record.fromCwd,
    toCwd: record.toCwd,
    handoffId: record.id,
    summary: record.summary,
  };
};

const moveOwnThread = async (
  deps: EnvironmentMcpDeps,
  session: McpSessionContext,
  { message, ...move }: Omit<typeof HandoffArgs.Type, "threadId">,
) => {
  if (session.delegationId !== undefined) {
    throw new Error("A worker stays on the machine its task runs on. Report to your parent.");
  }

  const threadId = ThreadId.make(session.threadId);
  const result = await deps.queueMove(threadId, move);
  if (result.kind === "moved") return { state: result.kind, ...describeMove(result) };

  const { thread } = result;
  const pending = thread.pendingEnvironmentMove;
  const nextMessage = pending === undefined ? undefined : message;
  await deps.setMoveMessage(threadId, nextMessage);
  const target = pending?.to ?? null;
  return {
    state: result.kind,
    threadId,
    to: environmentLabel(target),
    link: formatThreadLink(thread.title, threadId, target?.id),
    messageQueued: nextMessage !== undefined,
  };
};

const handoff = async (
  deps: EnvironmentMcpDeps,
  session: McpSessionContext,
  args: Record<string, unknown>,
) => {
  const { threadId = session.threadId, ...input } = Schema.decodeUnknownSync(HandoffArgs)(args);
  if (threadId === session.threadId) return moveOwnThread(deps, session, input);

  const { message, ...move } = input;
  if (message !== undefined) {
    throw new Error(
      "`message` is only for your own thread. Use scuttle_thread_send for another one.",
    );
  }

  return describeMove(await deps.moveThread(ThreadId.make(threadId), move));
};

export const dispatchEnvironmentMcpTool = (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: EnvironmentMcpDeps,
): Promise<unknown> =>
  name === "scuttle_environment_links" ? listLinks(deps) : handoff(deps, session, args);
