import type { Database } from "bun:sqlite";
import type { ThreadTurn } from "@scuttle/contracts";
import type * as EventBus from "../EventBus.ts";
import { readTurnFinalReport } from "../turnQueries.ts";
import { readAgentByPrimaryThreadId, updateAgentRow } from "./agentStore.ts";

// Longer than any one-line preview, so a cut never leaves visible half-finished Markdown.
export const AGENT_SUMMARY_LIMIT = 400;

export const recordAgentReply = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  turn: ThreadTurn,
): void => {
  if (turn.status !== "completed" || turn.origin === "bounce") return;
  const agent = readAgentByPrimaryThreadId(db, turn.threadId);
  if (!agent) return;
  const reply = (readTurnFinalReport(db, turn.id) ?? turn.assistantMessage).trim();
  if (reply.length === 0) return;
  const next = {
    ...agent,
    lastSummary: reply.slice(0, AGENT_SUMMARY_LIMIT),
    updatedAt: turn.completedAt ?? new Date().toISOString(),
  };
  updateAgentRow(db, next);
  eventBus.publishSync({ kind: "agent.upserted", agent: next });
};
