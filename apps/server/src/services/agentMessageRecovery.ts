import type { Database } from "bun:sqlite";
import { ThreadId } from "@scuttle/shared/ids";
import { enqueueTurn, moveQueuedTurnToFront } from "./threadQueueStore.ts";
import { decodeRouting } from "./turnRouting.ts";

interface RunningMessage {
  readonly id: string;
  readonly thread_id: string;
  readonly user_message: string;
  readonly routing_json: string;
  readonly final_report: string | null;
}

export const retryQueueId = (turnId: string) => "retry:" + turnId;

const runningMessages =
  "SELECT id, thread_id, user_message, routing_json, final_report FROM turns WHERE status='running' AND origin='agent' AND routing_json IS NOT NULL";

const requeue = (db: Database, row: RunningMessage, now: string, restart: boolean) => {
  const routing = decodeRouting(row.routing_json);
  if (routing?.kind !== "agentMessage") return false;
  if (row.final_report !== null) {
    db.query("UPDATE turns SET status='completed',completed_at=? WHERE id=?").run(now, row.id);
    return false;
  }
  const threadId = ThreadId.make(row.thread_id);
  const queued = enqueueTurn(db, {
    id: retryQueueId(row.id),
    threadId,
    prompt: row.user_message,
    origin: "agent",
    routing,
  });
  moveQueuedTurnToFront(db, threadId, queued.id);
  // On restart the normal recovery pass marks the old attempt interrupted and records its cost.
  if (!restart)
    db.query("UPDATE turns SET status='interrupted',completed_at=? WHERE id=?").run(now, row.id);
  return true;
};

export const recoverAgentMessages = (db: Database, now: string) => {
  for (const row of db.query<RunningMessage, []>(runningMessages).all())
    requeue(db, row, now, true);
};

export const requeuePrivateAnswer = (db: Database, turnId: string) => {
  const row = db.query<RunningMessage, [string]>(runningMessages + " AND id=?").get(turnId);
  return row && requeue(db, row, new Date().toISOString(), false);
};
