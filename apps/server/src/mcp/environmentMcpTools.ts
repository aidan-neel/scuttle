import {
  MoveEnvironmentInput,
  type EnvironmentList,
  environmentLabel,
  type MoveThreadEnvironmentResult,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const HandoffArgs = Schema.Struct({
  threadId: Schema.String.check(Schema.isPattern(/\S/)),
  ...MoveEnvironmentInput.fields,
});

export interface EnvironmentMcpDeps {
  readonly listEnvironments: () => Promise<EnvironmentList>;
  readonly moveThread: (
    threadId: ThreadId,
    input: MoveEnvironmentInput,
  ) => Promise<MoveThreadEnvironmentResult>;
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
      "Move another thread to a linked machine, or back to this one with `targetEnvironmentId: null`. Scuttle writes a handoff summary of the conversation, binds the thread to the target, and its next turn runs there. `targetCwd` names the folder on the target (absolute or ~/ path); omitted, the project's folder is used. The thread must not be in a turn. Its workers keep running where they are and report to it on the target. Returns the handoff record and the thread's `link`.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string", minLength: 1 },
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
      required: ["threadId", "targetEnvironmentId"],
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

const handoff = async (
  deps: EnvironmentMcpDeps,
  session: McpSessionContext,
  args: Record<string, unknown>,
) => {
  const input = Schema.decodeUnknownSync(HandoffArgs)(args);
  if (input.threadId === session.threadId) {
    throw new Error(
      "A thread cannot hand itself off mid-turn. Pass another thread, or ask the user to move this one from its menu.",
    );
  }

  const { threadId, ...move } = input;
  const { thread, handoff: record } = await deps.moveThread(ThreadId.make(threadId), move);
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

export const dispatchEnvironmentMcpTool = (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: EnvironmentMcpDeps,
): Promise<unknown> =>
  name === "scuttle_environment_links" ? listLinks(deps) : handoff(deps, session, args);
