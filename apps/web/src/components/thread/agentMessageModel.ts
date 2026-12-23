import type {
  ActivityItem,
  Agent,
  AgentDelegation,
  DelegationLink,
  Thread,
} from "@scuttle/contracts";
import { parseParentSteer } from "@scuttle/shared/crewSteer";
import { findParentAgent } from "@/components/agents/crewModel.ts";
import { type WorkerLook, workerLook } from "@/components/agents/workerLook.ts";

export type InboundAgentKind = "peer" | "agent" | "steer";

export interface InboundAgentMessage {
  readonly kind: InboundAgentKind;
  readonly rawAuthor: string;
  readonly body: string;
}

export type OutboundAgentVerb = "message" | "answer" | "steer";
export type OutboundAgentStatus = "sending" | "sent" | "failed";

export interface SentAgentMessage {
  readonly id: string;
  readonly verb: OutboundAgentVerb;
  readonly status: OutboundAgentStatus;
  readonly rawTarget: string;
  readonly body: string;
  readonly startedAt: string;
  readonly durationMs: number | null;
}

export interface AgentDirectory {
  readonly agents: ReadonlyArray<Agent>;
  readonly threads: ReadonlyArray<Thread>;
  readonly agentWork: Readonly<
    Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>
  >;
  /** Every worker in the workspace, known before any agent's own work has loaded. */
  readonly delegationLinks: ReadonlyArray<DelegationLink>;
}

export interface Counterparty {
  readonly name: string;
  readonly look: WorkerLook;
  /** The thread it works in, when this workspace knows it. */
  readonly threadId?: string | undefined;
}

const PEER_ENVELOPE = /^\[Peer message from ([^\]\n]+)\]:\s*\r?\n?([\s\S]*)$/;
const MCP_ENVELOPE = /^\[Message from ([^\]\n]+) via the Scuttle MCP server\]:\s*\r?\n?([\s\S]*)$/;

const OUTBOUND_PATTERNS: ReadonlyArray<{
  readonly verb: OutboundAgentVerb;
  readonly pattern: RegExp;
}> = [
  { verb: "message", pattern: /^(?:Sending|Sent) message to (.+)$/ },
  { verb: "answer", pattern: /^(?:Sending|Sent) answer to (.+)$/ },
  { verb: "steer", pattern: /^(?:Steering|Steered) (.+)$/ },
];

export const parseInboundAgentMessage = (
  userMessage: string,
  fallbackAuthor?: string,
): InboundAgentMessage => {
  const steer = parseParentSteer(userMessage);
  if (steer !== undefined) {
    return {
      kind: "steer",
      rawAuthor: fallbackAuthor ?? "the parent agent",
      body: steer,
    };
  }

  const peer = PEER_ENVELOPE.exec(userMessage);
  if (peer !== null) {
    const author = peer[1]?.trim();
    return {
      kind: "peer",
      rawAuthor: author && author.length > 0 ? author : (fallbackAuthor ?? "a peer"),
      body: (peer[2] ?? "").trim(),
    };
  }

  const mcp = MCP_ENVELOPE.exec(userMessage);
  if (mcp !== null) {
    const author = mcp[1]?.trim();
    return {
      kind: "agent",
      rawAuthor: author && author.length > 0 ? author : (fallbackAuthor ?? "an agent"),
      body: (mcp[2] ?? "").trim(),
    };
  }

  return {
    kind: "agent",
    rawAuthor: fallbackAuthor ?? "the parent agent",
    body: userMessage,
  };
};

const activityDurationMs = (activity: ActivityItem): number | null => {
  if (activity.durationMs !== undefined) return activity.durationMs;
  if (activity.completedAt === undefined) return null;
  const elapsed = Date.parse(activity.completedAt) - Date.parse(activity.startedAt);
  return Number.isFinite(elapsed) ? Math.max(0, elapsed) : null;
};

const matchOutboundActivity = (
  activity: ActivityItem,
): { readonly verb: OutboundAgentVerb; readonly target: string } | undefined => {
  const candidates = [activity.label, activity.activeLabel];
  for (const text of candidates) {
    const trimmed = text.trim();
    for (const entry of OUTBOUND_PATTERNS) {
      const match = entry.pattern.exec(trimmed);
      const target = match?.[1]?.trim();
      if (target && target.length > 0) {
        return { verb: entry.verb, target };
      }
    }
  }
  return undefined;
};

export const extractSentAgentMessages = (
  activities: ReadonlyArray<ActivityItem>,
): ReadonlyArray<SentAgentMessage> => {
  const result: SentAgentMessage[] = [];
  for (const activity of activities) {
    const matched = matchOutboundActivity(activity);
    if (matched === undefined) continue;
    const status: OutboundAgentStatus =
      activity.status === "running"
        ? "sending"
        : activity.status === "failed" || activity.kind === "error"
          ? "failed"
          : "sent";
    result.push({
      id: activity.id,
      verb: matched.verb,
      status,
      rawTarget: matched.target,
      body: activity.detail?.trim() ?? "",
      startedAt: activity.startedAt,
      durationMs: status === "sending" ? null : activityDurationMs(activity),
    });
  }
  return result;
};

type KnownWorker = Pick<
  AgentDelegation,
  "id" | "key" | "title" | "childThreadId" | "parentThreadId"
>;

const knownWorkers = (directory: AgentDirectory): ReadonlyArray<KnownWorker> => [
  ...Object.values(directory.agentWork).flatMap((work) => work.delegations),
  ...directory.delegationLinks.map((link) => ({ ...link, id: link.delegationId })),
];

const agentParty = (agent: Agent): Counterparty => ({
  name: agent.name,
  look: workerLook({ childThreadId: agent.primaryThreadId }, agent, undefined),
  threadId: agent.primaryThreadId,
});

const workerParty = (worker: KnownWorker, directory: AgentDirectory): Counterparty => ({
  name: worker.key?.trim() || worker.title.trim() || "A worker",
  look: workerLook(worker, undefined, findParentAgent(directory.agents, worker)),
  threadId: worker.childThreadId,
});

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const resolveAgentCounterparty = (raw: string, directory: AgentDirectory): Counterparty => {
  const trimmed = raw.trim();
  const normalized = trimmed.toLowerCase();

  const agent = directory.agents.find(
    (candidate) =>
      candidate.id === trimmed ||
      candidate.primaryThreadId === trimmed ||
      candidate.name.trim().toLowerCase() === normalized,
  );
  if (agent !== undefined) return agentParty(agent);

  const worker = knownWorkers(directory).find(
    (candidate) =>
      candidate.id === trimmed ||
      candidate.childThreadId === trimmed ||
      candidate.key?.toLowerCase() === normalized,
  );
  if (worker !== undefined) return workerParty(worker, directory);

  const thread = directory.threads.find((candidate) => candidate.id === trimmed);
  const name = thread?.title.trim() || trimmed;
  return {
    name: upperFirst(name),
    look: workerLook({ childThreadId: trimmed }, undefined, undefined),
    ...(thread === undefined ? {} : { threadId: thread.id }),
  };
};

/** The bot or worker a thread belongs to; a thread the user started is nobody's. */
export const resolveThreadSelf = (
  threadId: string,
  directory: AgentDirectory,
): Counterparty | undefined => {
  const agent = directory.agents.find((candidate) => candidate.primaryThreadId === threadId);
  if (agent !== undefined) return agentParty(agent);

  const worker = knownWorkers(directory).find((candidate) => candidate.childThreadId === threadId);
  return worker === undefined ? undefined : workerParty(worker, directory);
};

interface HandoffWords {
  /** Joins sender and recipient: `Moss to Harbor`. */
  readonly between: string;
  /** Opens a label whose recipient has no name of its own. */
  readonly fromNobody: string;
  /** Opens a label whose sender has no name of its own. */
  readonly toNobody: string;
}

const HANDOFF_WORDS: Record<OutboundAgentVerb, HandoffWords> = {
  message: { between: "to", fromNobody: "From", toNobody: "To" },
  answer: { between: "answered", fromNobody: "Answer from", toNobody: "Answered" },
  steer: { between: "steered", fromNobody: "Steered by", toNobody: "Steered" },
};

export const handoffWords = (verb: OutboundAgentVerb): HandoffWords => HANDOFF_WORDS[verb];

export interface SentCluster {
  readonly id: string;
  readonly verb: OutboundAgentVerb;
  readonly rawTarget: string;
  readonly messages: ReadonlyArray<SentAgentMessage>;
}

/** Messages in a row to the same agent share one label and one face. */
export const clusterSentMessages = (
  messages: ReadonlyArray<SentAgentMessage>,
): ReadonlyArray<SentCluster> => {
  const clusters: Array<SentCluster> = [];
  for (const message of messages) {
    const last = clusters.at(-1);
    if (last?.rawTarget === message.rawTarget && last.verb === message.verb) {
      clusters[clusters.length - 1] = { ...last, messages: [...last.messages, message] };
      continue;
    }
    const { id, verb, rawTarget } = message;
    clusters.push({ id, verb, rawTarget, messages: [message] });
  }

  return clusters;
};

const LONG_MESSAGE_CHARS = 700;
const LONG_MESSAGE_LINES = 12;

export const isLongMessage = (body: string): boolean =>
  body.length > LONG_MESSAGE_CHARS || body.split("\n").length > LONG_MESSAGE_LINES;
