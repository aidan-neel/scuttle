import { readPendingMoveRequestId } from "./environment/pendingEnvironmentMoveStore.ts";
import type { Database } from "bun:sqlite";
import type { Thread, QueuedTurn } from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import { readTurnById } from "./turnQueries.ts";
import { readRouting } from "./turnRouting.ts";
import {
  cancelQueuedTurnRow,
  enqueueTurn,
  listQueuedTurnsByThread,
  moveQueuedTurnToFront,
} from "./threadQueueStore.ts";
import type { ActiveRun } from "./turnRunner.ts";
import { hasPendingThreadLocation } from "./threadLocationUpdate.ts";

export const prepareContinuation = (
  db: Database,
  thread: Thread,
  active: ActiveRun | undefined,
) => {
  if (
    !active ||
    active.settling ||
    active.steering ||
    active.superseded ||
    active.controller.signal.aborted ||
    !thread.providerSessionId ||
    (thread.pendingEnvironmentMove && !thread.pendingEnvironmentMove.failure) ||
    thread.status.kind !== "running" ||
    hasPendingThreadLocation(db, thread.id)
  )
    return;
  const { origin, turnId } = active;
  if (origin !== "user" && origin !== "system") return;
  if (db.query("SELECT 1 FROM approvals WHERE thread_id=? AND status='pending'").get(thread.id))
    return;
  if (listQueuedTurnsByThread(db, thread.id).some((item) => item.origin === "agent")) return;
  const turn = readTurnById(db, turnId, thread.modelSelection);
  if (
    !turn ||
    turn.status !== "running" ||
    turn.activities.some((a) => a.kind === "compaction" && a.status === "running")
  )
    return;
  const prior = readRouting(db, "turns", turnId);
  const originalTurnId = prior?.kind === "continuation" ? prior.originalTurnId : turnId;
  return () => {
    if (pendingContinuation(db, thread.id)) throw new Error("A continuation is already pending.");
    const item = enqueueTurn(db, {
      id: "resume:" + turnId,
      threadId: thread.id,
      prompt: [turn.userMessage, ...(turn.steeringMessages ?? []).map((m) => m.prompt)].join(
        "\n\n",
      ),
      origin,
      routing: { kind: "continuation", originalTurnId, previousTurnId: turnId, origin },
      ...omitUndefined({ attachments: turn.attachments, promptChips: turn.promptChips }),
    });
    moveQueuedTurnToFront(db, thread.id, item.id);
  };
};

export const pendingContinuation = (db: Database, threadId: string) =>
  db
    .query<{ id: string; routing_json: string }, [string]>(
      "SELECT id,routing_json FROM queued_turns WHERE thread_id=? AND status='queued' AND id LIKE 'resume:%'",
    )
    .get(threadId);

export const cancelContinuation = (
  db: Database,
  threadId: ThreadId,
  active: ActiveRun | undefined,
  expected?: TurnId,
) => {
  if (expected && active?.turnId !== expected) return false;
  const item = pendingContinuation(db, threadId);
  return !!item && cancelQueuedTurnRow(db, threadId, item.id);
};

// A move waits for the messages it found. Later arrivals travel with the ordinary queue.
export const afterMovePrefix = (requestId: string) => "after-move:" + requestId + ":";
export const beforeMove = (
  db: Database,
  threadId: ThreadId,
  queue = listQueuedTurnsByThread(db, threadId),
  requestId = readPendingMoveRequestId(db, threadId),
) => {
  const earlier = queue.filter(
    (item) => !requestId || !item.id.startsWith(afterMovePrefix(requestId)),
  );
  return (
    earlier.find(
      (item) =>
        item.origin === "agent" &&
        readRouting(db, "queued_turns", item.id)?.kind === "agentMessage",
    ) ?? earlier.find((item) => item.id.startsWith("resume:"))
  );
};

export const nextRoutedTurn = (db: Database, queue: ReadonlyArray<QueuedTurn>) => {
  const first = queue[0];
  if (!first) return;
  const requestId = readPendingMoveRequestId(db, first.threadId);
  if (!requestId && !first.id.startsWith("resume:")) return first;
  return beforeMove(db, first.threadId, queue, requestId) ?? first;
};

export const continuationState = (db: Database, threadId: string, turnId: string | undefined) => {
  const link = turnId ? readRouting(db, "turns", turnId) : undefined;
  const root = link?.kind === "continuation" ? link.originalTurnId : turnId;
  const pending = pendingContinuation(db, threadId);
  const route = pending && readRouting(db, "queued_turns", pending.id);
  if (route?.kind === "continuation" && (!root || route.originalTurnId === root))
    return { pending: true, turnId: route.originalTurnId };
  if (!root) return { pending: false, turnId };
  const next = db
    .query<{ id: string }, [string, string]>(
      `SELECT id FROM turns WHERE thread_id=?1 AND json_valid(routing_json)
      AND json_extract(routing_json,'$.kind')='continuation'
      AND json_extract(routing_json,'$.originalTurnId')=?2
      ORDER BY seq DESC LIMIT 1`,
    )
    .get(threadId, root);
  return { pending: false, turnId: next?.id ?? turnId };
};
