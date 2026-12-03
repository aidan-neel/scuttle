import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { isActiveDelegation } from "../services/agent/agentCrew.ts";
import { readAgentByPrimaryThreadId } from "../services/agent/agentStore.ts";
import {
  listDelegationsByIssue,
  listDelegationsByParentThread,
  readDelegationByChildThreadId,
} from "../services/agent/agentWorkStore.ts";
import { LISTED_FINDINGS, MAX_FINDING_CHARS } from "../services/agent/crewFindings.ts";
import type * as AgentService from "../services/AgentService.ts";
import { readCallerProviderKind } from "../services/antigravityOrchestration.ts";
import { readThreadById } from "../services/threadStore.ts";
import { threadLocation } from "./delegationRows.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const MEMBER_LIMIT = 20;
const SCAN_LIMIT = 100;
const SUMMARY_LIMIT = 400;
const MESSAGE_LIMIT = 8_000;

const PeerMessageArgs = Schema.Struct({
  target: Schema.String.check(Schema.isPattern(/\S/)),
  message: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(MESSAGE_LIMIT)),
});

const FindingsArgs = Schema.Struct({ share: Schema.optionalKey(Schema.String) });

export const PEER_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_team_list",
    title: "List Crew",
    description: `List your crew: \`self\`, the \`parent\` thread that delegated you (null on a Captain or plain thread), \`peers\` (workers with the same parent thread or the same linked issue), and \`children\` (workers you started). Each worker has its key, delegationId, childThreadId, title, role, status, branch, worktreePath, and summary. Workers with the same worktreePath share one checkout and one PR branch. Active workers come first, at most ${MEMBER_LIMIT} per list; \`morePeers\` and \`moreChildren\` count the rest.`,
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "scuttle_peer_message",
    title: "Message Peer Worker",
    description:
      "Send a message straight to another worker in your crew, to split files, hand over an interface, or warn about a change. `target` is a key (SCUT-4, any case), delegationId, or childThreadId from scuttle_team_list. A running worker gets it as its next turn, so it is never interrupted (`delivery: queued`); a settled worker reopens, handles it, and settles again (`delivery: started`). Returns `{delivered, delivery, target}`. It does not wait for a reply: the peer answers with its own scuttle_peer_message. Use scuttle_ask_parent for questions to your parent. Only Antigravity workers can message Antigravity workers.",
    inputSchema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          minLength: 1,
          description: "Key, delegationId, or childThreadId.",
        },
        message: { type: "string", minLength: 1, maxLength: MESSAGE_LIMIT },
      },
      required: ["target", "message"],
    },
  },
  {
    name: "scuttle_findings",
    title: "Crew Findings",
    description: `Share what you learned with your whole crew while it works, and read its newest ${LISTED_FINDINGS} findings. Share a fact or decision that changes how others should work: a root cause, a settled interface, a trap to avoid. Not status, questions, or instructions. Pass \`share\` to add one, or nothing to only read. Crewmates get new findings at the start of their next turn, so read here mid-turn before work that depends on theirs.`,
    inputSchema: {
      type: "object",
      properties: {
        share: {
          type: "string",
          maxLength: MAX_FINDING_CHARS,
          description: "The finding, in one or two sentences. Never a secret.",
        },
      },
      required: [],
    },
  },
];

export const PEER_MCP_TOOL_NAMES = PEER_MCP_TOOLS.map((tool) => tool.name);

const describeWorker = (db: Database, worker: AgentDelegation) => ({
  ...(worker.key !== undefined ? { key: worker.key } : {}),
  delegationId: worker.id,
  childThreadId: worker.childThreadId,
  title: worker.title,
  role: worker.role,
  status: worker.status,
  ...threadLocation(db, worker.childThreadId),
  summary:
    worker.resultSummary !== undefined && worker.resultSummary.length > SUMMARY_LIMIT
      ? `${worker.resultSummary.slice(0, SUMMARY_LIMIT)}...`
      : (worker.resultSummary ?? null),
});

const describeWorkers = (db: Database, workers: ReadonlyArray<AgentDelegation>) => {
  const ordered = [
    ...workers.filter(isActiveDelegation),
    ...workers.filter((worker) => !isActiveDelegation(worker)),
  ];
  return {
    shown: ordered.slice(0, MEMBER_LIMIT).map((worker) => describeWorker(db, worker)),
    more: Math.max(0, ordered.length - MEMBER_LIMIT),
  };
};

const describeParent = (db: Database, parentThreadId: ThreadId) => {
  const agent = readAgentByPrimaryThreadId(db, parentThreadId);
  const delegation = readDelegationByChildThreadId(db, parentThreadId);
  const thread = readThreadById(db, parentThreadId);
  return {
    threadId: parentThreadId,
    kind: agent ? ("agent" as const) : delegation ? ("worker" as const) : ("thread" as const),
    title: agent?.name ?? delegation?.title ?? thread?.title ?? parentThreadId,
    ...(agent ? { agentId: agent.id } : {}),
    ...(delegation?.key !== undefined ? { key: delegation.key } : {}),
    ...(delegation ? { delegationId: delegation.id } : {}),
    ...threadLocation(db, parentThreadId),
  };
};

const listTeam = (db: Database, callerThreadId: string) => {
  const threadId = ThreadId.make(callerThreadId);
  const own = readDelegationByChildThreadId(db, threadId);
  const children = listDelegationsByParentThread(db, threadId, SCAN_LIMIT);
  const siblings = own ? listDelegationsByParentThread(db, own.parentThreadId, SCAN_LIMIT) : [];
  const sameIssue = own?.issueId ? listDelegationsByIssue(db, own.issueId) : [];
  const notPeers = new Set<string>([
    ...(own ? [own.id] : []),
    ...children.map((child) => child.id),
  ]);
  const candidates = new Map([...siblings, ...sameIssue].map((worker) => [worker.id, worker]));
  const peers = [...candidates.values()].filter(
    (worker) => !notPeers.has(worker.id) && worker.childThreadId !== threadId,
  );

  const shownPeers = describeWorkers(db, peers);
  const shownChildren = describeWorkers(db, children);
  return {
    self: {
      threadId,
      ...(own?.key !== undefined ? { key: own.key } : {}),
      ...(own ? { delegationId: own.id, role: own.role } : {}),
      ...threadLocation(db, threadId),
    },
    parent: own ? describeParent(db, own.parentThreadId) : null,
    peers: shownPeers.shown,
    children: shownChildren.shown,
    ...(shownPeers.more > 0 ? { morePeers: shownPeers.more } : {}),
    ...(shownChildren.more > 0 ? { moreChildren: shownChildren.more } : {}),
  };
};

export const dispatchPeerMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  services: {
    readonly db: Database;
    readonly agents: Pick<AgentService.AgentService["Service"], "messagePeer" | "crewFindings">;
  },
): Promise<unknown> => {
  const { db, agents } = services;
  if (name === "scuttle_team_list") return listTeam(db, session.threadId);
  if (name === "scuttle_findings") {
    const { share = "" } = Schema.decodeUnknownSync(FindingsArgs)(args);
    const findings = await Effect.runPromise(
      agents.crewFindings(
        ThreadId.make(session.threadId),
        share,
        readCallerProviderKind(db, session),
      ),
    );
    return { findings };
  }
  const input = Schema.decodeUnknownSync(PeerMessageArgs)(args);
  const { delivery, delegation } = await Effect.runPromise(
    agents.messagePeer(
      ThreadId.make(session.threadId),
      input.target,
      input.message.trim(),
      readCallerProviderKind(db, session),
    ),
  );
  return {
    delivered: true,
    delivery,
    target: {
      ...(delegation.key !== undefined ? { key: delegation.key } : {}),
      delegationId: delegation.id,
      childThreadId: delegation.childThreadId,
      status: delegation.status,
    },
  };
};
