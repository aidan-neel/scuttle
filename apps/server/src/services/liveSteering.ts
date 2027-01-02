import type { Database } from "bun:sqlite";
import { looksLikeSkillInvocation } from "./SkillService.ts";
import type { SteeringMessage, Thread, ThreadTurn, TurnOrigin } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as EventBus from "./EventBus.ts";
import { hasOpenQuestion } from "./openQuestions.ts";
import { hasPendingThreadLocation } from "./threadLocationUpdate.ts";
import { publishQueue, turnStartError } from "./threadQueueDispatch.ts";
import { readQueuedTurnById } from "./threadQueueStore.ts";
import { readTurnById } from "./threadStore.ts";
import { readRouting } from "./turnRouting.ts";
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
    // A routed message needs its own turn, and a private answer must not take on other work.
    (queuedId && readRouting(db, "queued_turns", queuedId)) ||
    readRouting(db, "turns", run.turnId)?.kind === "agentMessage" ||
    (run.origin !== origin &&
      !(origin === "agent" && run.origin === "user" && thread.captainThreadId)) ||
    !input.prompt.trim() ||
    input.attachments?.length ||
    input.promptChips?.length ||
    looksLikeSkillInvocation(input.prompt) ||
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
    const original = readTurnById(db, run.turnId, thread.modelSelection);
    if (!original || original.status !== "running")
      throw new Error("The turn stopped before steering.");
    const message: SteeringMessage = {
      id: queuedId ?? crypto.randomUUID(),
      origin,
      prompt: input.prompt,
      createdAt: new Date().toISOString(),
      assistantMessageOffset: (run.overlayTurn?.(original) ?? original).assistantMessage.length,
    };
    if (queuedId) {
      db.transaction(() => {
        if (!Bun.deepEquals(input, readQueuedTurnById(db, thread.id, queuedId)))
          throw new Error("The queued message changed before steering.");
        db.query(
          "UPDATE queued_turns SET status='steering' WHERE thread_id=? AND id=? AND status='queued'",
        ).run(thread.id, queuedId);
      })();
      publishQueue(db, eventBus, thread.id);
    }
    let accepted = false;
    try {
      accepted = await send(input.prompt);
    } finally {
      db.transaction(() => {
        if (accepted)
          db.query(
            "UPDATE turns SET steering_json=json_insert(COALESCE(steering_json,'[]'),'$[#]',json(?)) WHERE id=? AND thread_id=?",
          ).run(JSON.stringify(message), run.turnId, thread.id);
        if (queuedId)
          db.query(
            "UPDATE queued_turns SET status=?, updated_at=? WHERE thread_id=? AND id=? AND status='steering'",
          ).run(accepted ? "promoted" : "queued", new Date().toISOString(), thread.id, queuedId);
      })();
      if (queuedId && !accepted) publishQueue(db, eventBus, thread.id);
    }
    if (!accepted) {
      if (activeRuns.get(thread.id) !== run || run.controller.signal.aborted)
        throw new Error("The turn stopped during steering.");
      return undefined;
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
