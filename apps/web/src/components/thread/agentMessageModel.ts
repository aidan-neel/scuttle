import type { ActivityItem, Agent, AgentDelegation, Thread } from "@scuttle/contracts";
import { type BotAvatar, botAvatarFor } from "@scuttle/shared/botAvatar";
import { parseParentSteer } from "@scuttle/shared/crewSteer";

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
}

export interface ResolvedCounterparty {
  readonly label: string;
  readonly avatar?: BotAvatar | undefined;
  readonly subtitle?: string | undefined;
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

export const resolveAgentCounterparty = (
  raw: string,
  directory: AgentDirectory,
): ResolvedCounterparty => {
  const trimmed = raw.trim();
  const normalized = trimmed.toLowerCase();

  for (const agent of directory.agents) {
    if (
      agent.id === trimmed ||
      agent.primaryThreadId === trimmed ||
      agent.name.trim().toLowerCase() === normalized
    ) {
      return {
        label: agent.name,
        avatar: botAvatarFor(agent),
      };
    }
  }

  for (const work of Object.values(directory.agentWork)) {
    for (const delegation of work.delegations) {
      if (
        delegation.id === trimmed ||
        delegation.childThreadId === trimmed ||
        delegation.key?.toLowerCase() === normalized
      ) {
        const title = delegation.title.trim();
        const key = delegation.key?.trim();
        if (title.length > 0) {
          return {
            label: title,
            subtitle: key && key !== title ? key : undefined,
          };
        }
        return { label: key ?? trimmed };
      }
    }
  }

  for (const thread of directory.threads) {
    if (thread.id === trimmed && thread.title.trim().length > 0) {
      return { label: thread.title.trim() };
    }
  }

  return { label: trimmed };
};

export const outboundActionCopy = (
  verb: OutboundAgentVerb,
  status: OutboundAgentStatus,
): string => {
  if (status === "failed") {
    switch (verb) {
      case "message":
        return "Failed to message";
      case "answer":
        return "Failed to answer";
      case "steer":
        return "Failed to steer";
    }
  }
  if (status === "sending") {
    switch (verb) {
      case "message":
        return "Sending message to";
      case "answer":
        return "Sending answer to";
      case "steer":
        return "Steering";
    }
  }
  switch (verb) {
    case "message":
      return "Sent message to";
    case "answer":
      return "Sent answer to";
    case "steer":
      return "Steered";
  }
};

export const messagePreviewLine = (body: string, max = 96): string => {
  const flat = body
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[`*_~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1)}…`;
};
