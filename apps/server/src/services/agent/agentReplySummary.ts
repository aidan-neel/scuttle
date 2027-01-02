import { readRouting } from "../turnRouting.ts";
import type { Database } from "bun:sqlite";
import type { Agent, ThreadTurn } from "@scuttle/contracts";
import type * as EventBus from "../EventBus.ts";
import { readTurnFinalReport } from "../turnQueries.ts";
import { readAgentByPrimaryThreadId, updateAgentRow } from "./agentStore.ts";

// Longer than any one-line preview, so a cut never leaves visible half-finished Markdown.
export const AGENT_SUMMARY_LIMIT = 400;

const turnReplySummary = (db: Database, turn: ThreadTurn): string | undefined => {
  if (
    turn.status !== "completed" ||
    (turn.origin === "agent" && readRouting(db, "turns", turn.id)?.kind === "agentMessage")
  )
    return undefined;
  const reply =
    turn.origin === "bounce"
      ? (turn.userNote ?? "")
      : (readTurnFinalReport(db, turn.id) ?? turn.assistantMessage).trim();

  return reply.length === 0 ? undefined : reply.slice(0, AGENT_SUMMARY_LIMIT);
};

export const recordAgentReply = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  turn: ThreadTurn,
): void => {
  const agent = readAgentByPrimaryThreadId(db, turn.threadId);
  if (!agent) return;
  const summary = turnReplySummary(db, turn);
  if (summary === undefined) return;
  const next = {
    ...agent,
    lastSummary: summary,
    updatedAt: turn.completedAt ?? new Date().toISOString(),
  };
  updateAgentRow(db, next);
  eventBus.publishSync({ kind: "agent.upserted", agent: next });
};

const latestReplySummary = (db: Database, turns: ReadonlyArray<ThreadTurn>): string | undefined => {
  for (const turn of turns.toReversed()) {
    const summary = turnReplySummary(db, turn);
    if (summary !== undefined) return summary;
  }

  return undefined;
};

export const resetAgentSummaryToTurns = (
  db: Database,
  threadId: string,
  turns: ReadonlyArray<ThreadTurn>,
  updatedAt: string,
): Agent | null => {
  const agent = readAgentByPrimaryThreadId(db, threadId);
  if (!agent) return null;

  const { lastSummary: _removed, ...rest } = agent;
  const summary = latestReplySummary(db, turns);
  const next: Agent =
    summary === undefined ? { ...rest, updatedAt } : { ...rest, lastSummary: summary, updatedAt };
  updateAgentRow(db, next);

  return next;
};
