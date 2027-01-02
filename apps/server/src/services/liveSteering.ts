import type { Database } from "bun:sqlite";
import type { Thread, ThreadTurn, TurnOrigin } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as EventBus from "./EventBus.ts";
import { hasOpenQuestion } from "./openQuestions.ts";
import { hasPendingThreadLocation } from "./threadLocationUpdate.ts";
import { publishQueue, turnStartError } from "./threadQueueDispatch.ts";
import { claimQueuedTurn, readQueuedTurnById } from "./threadQueueStore.ts";
import { readTurnById } from "./threadStore.ts";
import type { TurnMessageInput } from "./turnRunInput.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";

interface SteeringState {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: ReadonlyMap<string, PendingApprovalResolver>;
}

export function liveSteer(
  state: SteeringState,
  thread: Thread,
  input: TurnMessageInput,
  origin: TurnOrigin,
  queuedId?: string,
) {
  const { db, activeRuns, pendingApprovals, eventBus } = state;
  const run = activeRuns.get(thread.id);
  const send = run?.steer;
  if (
    !run?.startedWith ||
    !send ||
    run.startedWith.interactionMode !== thread.interactionMode ||
    run.startedWith.runtimeMode !== thread.runtimeMode ||
    !Bun.deepEquals(run.startedWith.modelSelection, thread.modelSelection) ||
    run.settling ||
    run.controller.signal.aborted ||
    (run.origin !== origin &&
      !(origin === "agent" && run.origin === "user" && thread.captainThreadId)) ||
    !input.prompt.trim() ||
    input.attachments?.length ||
    input.promptChips?.length ||
    input.prompt.trimStart().startsWith("/") ||
    (input.modelSelection && !Bun.deepEquals(input.modelSelection, thread.modelSelection)) ||
    (input.runtimeMode && input.runtimeMode !== thread.runtimeMode) ||
    (input.interactionMode && input.interactionMode !== thread.interactionMode) ||
    hasPendingThreadLocation(db, thread.id) ||
    hasOpenQuestion(db, thread.id) ||
    [...pendingApprovals.values()].some((p) => p.turnId === run.turnId)
  )
    return undefined;

  const attempt = async (): Promise<ThreadTurn | undefined> => {
    const accepted = await send(input.prompt);
    if (activeRuns.get(thread.id) !== run || run.controller.signal.aborted)
      throw new Error("The turn stopped during steering.");
    if (!accepted) return undefined;
    db.query(
      "UPDATE turns SET user_message = user_message || ? WHERE id = ? AND status='running'",
    ).run("\n\n" + input.prompt, run.turnId);
    if (queuedId && Bun.deepEquals(input, readQueuedTurnById(db, thread.id, queuedId))) {
      claimQueuedTurn(db, thread.id, queuedId);
      publishQueue(db, eventBus, thread.id);
    }
    const stored = readTurnById(db, run.turnId, thread.modelSelection);
    const turn = stored && (run.overlayTurn?.(stored) ?? stored);
    if (!turn) throw new Error("The steered turn is no longer available.");
    eventBus.publishSync({ kind: "turn.upserted", turn });
    return turn;
  };
  return Effect.tryPromise({
    try: async () => {
      if (run.steering) throw new Error("A steering message is still being delivered.");
      run.steering = attempt();
      try {
        return await run.steering;
      } finally {
        run.steering = undefined;
      }
    },
    catch: turnStartError,
  });
}
