import type { Database } from "bun:sqlite";
import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import type { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import { checkParentControl } from "../antigravityOrchestration.ts";
import type { SettleWorker } from "./agentWorkerSettle.ts";
import { readDelegationByChildThreadId, readDelegationByDelegationId } from "./agentWorkStore.ts";
import { AgentServiceError, notFound } from "./errors.ts";
import { type DeliverToWorker, isReopenable, reopenDelegationRow } from "./workerDelivery.ts";

const isFollowUpTurn = (delegation: AgentDelegation, turn: ThreadTurn): boolean =>
  isReopenable(delegation) &&
  delegation.completedAt !== undefined &&
  turn.startedAt > delegation.completedAt;

const rejected = (detail: string) => new AgentServiceError({ reason: "rejected", detail });

export const makeDelegationFollowUpOps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly deliver: DeliverToWorker;
  readonly waitForWorker: (caller: ThreadId, target: string) => Effect.Effect<void>;
  readonly settleWorker: SettleWorker;
}) => {
  const { db, eventBus, deliver } = deps;

  const resettleFollowUpTurn = (turn: ThreadTurn): void => {
    const delegation = readDelegationByChildThreadId(db, turn.threadId);
    if (delegation === null || !isFollowUpTurn(delegation, turn)) return;
    const reopened = reopenDelegationRow(db, delegation);
    deps.settleWorker(turn, reopened);
  };

  const messageDelegation = Effect.fn("AgentService.messageDelegation")(function* (
    delegationId: AgentDelegationId,
    message: string,
  ) {
    const existing = readDelegationByDelegationId(db, delegationId);
    if (!existing) return yield* notFound("Delegation", delegationId);
    yield* deps.waitForWorker(existing.parentThreadId, existing.id);

    const delegation = readDelegationByDelegationId(db, delegationId) ?? existing;
    const agyBlocked = checkParentControl(db, delegation, "messaging a worker");
    if (agyBlocked !== null) return yield* rejected(agyBlocked);
    if (delegation.status === "queued")
      return yield* rejected("Worker is queued. Message it once it starts.");
    if (delegation.status === "waiting_parent")
      return yield* rejected(
        `Worker ${delegation.key ?? delegation.id} is blocked on a question. Reply with scuttle_task_answer.`,
      );
    return yield* deliver(delegation, message);
  });

  // A queued message or a wakeup starts a turn on a worker that already settled.
  const reopenForAutomaticTurn = (turn: ThreadTurn): void => {
    if (turn.origin !== "agent" && turn.origin !== "system") return;
    const delegation = readDelegationByChildThreadId(db, turn.threadId);
    if (delegation === null || !isReopenable(delegation)) return;
    const reopened = reopenDelegationRow(db, delegation);
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: reopened });
  };

  return { resettleFollowUpTurn, messageDelegation, reopenForAutomaticTurn };
};
