import type { MessageTarget } from "./messageDirectory.ts";
import type { Thread, ThreadStatus, ThreadTurn } from "@scuttle/contracts";

export type BotStatus = "idle" | "running" | "waiting" | "failed";

const DESCRIPTION_LIMIT = 280;
const READ_TEXT_LIMIT = 4_000;
export const REPLY_LIMIT = 20_000;

export const botStatus = (status: ThreadStatus): BotStatus => {
  switch (status.kind) {
    case "idle":
      return "idle";
    case "running":
      return "running";
    case "needs-input":
      return "waiting";
    case "error":
      return "failed";
  }
};

export const clipText = (text: string, limit: number): string => {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n…[truncated ${text.length - limit} more characters]`;
};

const latest = (a: string, b: string | undefined): string => (b !== undefined && b > a ? b : a);

export const describeBot = (
  agent: MessageTarget,
  thread: Thread | null,
  queuedMessages: number,
) => ({
  id: agent.id,
  name: agent.name,
  project: agent.projectName,
  description: clipText(agent.purpose.trim(), DESCRIPTION_LIMIT),
  status: thread === null ? ("failed" as const) : botStatus(thread.status),
  primaryThreadId: agent.primaryThreadId,
  lastActivityAt: latest(agent.updatedAt, thread?.updatedAt),
  queuedMessages,
});

export type BotSummary = ReturnType<typeof describeBot>;

export const turnReply = (turn: ThreadTurn, finalReport: string | undefined): string =>
  (finalReport ?? turn.assistantMessage).trim();

export const describeTurn = (turn: ThreadTurn, finalReport: string | undefined) => ({
  turnId: turn.id,
  from: turn.origin ?? "user",
  status: turn.status,
  startedAt: turn.startedAt,
  ...(turn.completedAt === undefined ? {} : { completedAt: turn.completedAt }),
  message: clipText(turn.userMessage, READ_TEXT_LIMIT),
  reply: clipText(turnReply(turn, finalReport), READ_TEXT_LIMIT),
  ...(turn.error === undefined ? {} : { error: turn.error }),
});

const normalizeName = (name: string) => name.trim().toLowerCase();

export type BotMatch =
  | { readonly kind: "found"; readonly agent: MessageTarget }
  | { readonly kind: "missing"; readonly detail: string };

export const matchBot = (agents: ReadonlyArray<MessageTarget>, target: string): BotMatch => {
  const byId = agents.find((agent) => agent.id === target.trim());
  if (byId) return { kind: "found", agent: byId };

  const byName = agents.filter((agent) => normalizeName(agent.name) === normalizeName(target));
  if (byName.length === 1 && byName[0] !== undefined) return { kind: "found", agent: byName[0] };

  if (byName.length > 1) {
    const choices = byName.map((agent) => `${agent.id} (${agent.projectName})`).join(", ");
    return {
      kind: "missing",
      detail: `${byName.length} agents are named "${target}": ${choices}. Pass the id instead.`,
    };
  }

  if (agents.length === 0) {
    return {
      kind: "missing",
      detail: "Scuttle has no agents yet. Add a project in Scuttle to create its agent.",
    };
  }

  const names = agents.map((agent) => agent.name).join(", ");
  return {
    kind: "missing",
    detail: `No agent matches "${target}". agents: ${names}. Call scuttle_heads_list for their ids.`,
  };
};

export const externalPrompt = (message: string, from: string | undefined): string =>
  `[Message from ${from === undefined ? "an outside app" : from} via the Scuttle MCP server]:\n${message}`;
