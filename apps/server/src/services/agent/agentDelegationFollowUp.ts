import type { Database } from "bun:sqlite";
import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import type { AgentDelegationId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import type * as ThreadService from "../ThreadService.ts";
import { checkParentControl } from "../antigravityOrchestration.ts";
import { readThreadById } from "../threadStore.ts";
import type { SettleWorker } from "./agentWorkerSettle.ts";
import {
  readDelegationByChildThreadId,
  readDelegationByDelegationId,
  updateDelegationRow,
} from "./agentWorkStore.ts";
import type { WorkerSlots } from "./agentWorkerSlots.ts";
import { AgentServiceError } from "./errors.ts";

const REOPENABLE = new Set<AgentDelegation["status"]>(["completed", "needs_review", "failed"]);

export const isReopenable = (delegation: AgentDelegation): boolean =>
  REOPENABLE.has(delegation.status);

export const reopenDelegationRow = (db: Database, delegation: AgentDelegation): AgentDelegation => {
  db.prepare(
    "UPDATE agent_delegations SET status = 'running', result_summary = NULL, completed_at = NULL, parent_notified_at = NULL WHERE id = ?",
  ).run(delegation.id);
  const {
    resultSummary: _summary,
    completedAt: _completed,
    parentNotifiedAt: _notified,
    ...rest
  } = delegation;
  return { ...rest, status: "running" };
};

export const isFollowUpTurn = (delegation: AgentDelegation, turn: ThreadTurn): boolean =>
  REOPENABLE.has(delegation.status) &&
  delegation.completedAt !== undefined &&
  turn.startedAt > delegation.completedAt;

export const makeDelegationFollowUpOps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threads: ThreadService.ThreadService["Service"];
  readonly slots: Pick<WorkerSlots, "requireFree">;
  readonly admitRun: (delegation: AgentDelegation) => string | null;
  readonly settleWorker: SettleWorker;
}) => {
  const { db, eventBus, threads, slots } = deps;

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
    const delegation = readDelegationByDelegationId(db, delegationId);
    if (!delegation)
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Delegation "${delegationId}" was not found.`,
      });
    if (delegation.status === "canceled")
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: `Delegation ${delegation.key ?? delegation.id} was canceled. Delegate a new task instead.`,
      });
    const agyBlocked = checkParentControl(db, delegation, "messaging a worker");
    if (agyBlocked !== null)
      return yield* new AgentServiceError({ reason: "rejected", detail: agyBlocked });
    const child = readThreadById(db, delegation.childThreadId);
    if (delegation.status === "waiting_parent")
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: `Worker ${delegation.key ?? delegation.id} is blocked on a question. Reply with scuttle_task_answer.`,
      });
    if (child?.status.kind === "running")
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: `Worker ${delegation.key ?? delegation.id} is still running. End your turn; Scuttle wakes you when it settles, then send the follow-up.`,
      });
    const overBudget = deps.admitRun(delegation);
    if (overBudget !== null)
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: `Worker ${delegation.key ?? delegation.id} cannot take more work because ${overBudget}. Delegate a fresh worker if the work still matters.`,
      });
    if (isReopenable(delegation)) yield* slots.requireFree();
    const reopened = isReopenable(delegation) ? reopenDelegationRow(db, delegation) : delegation;
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: reopened });
    const turn = yield* threads
      .sendTurn(delegation.childThreadId, { prompt: message }, { origin: "agent" })
      .pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (reopened === delegation) return;
            updateDelegationRow(db, delegation);
            eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
          }),
        ),
        Effect.mapError(
          (err) => new AgentServiceError({ reason: "rejected", detail: err.message }),
        ),
      );
    return { delegation: reopened, turnId: turn.id };
  });

  // A queued peer message or a wakeup starts a turn on a worker that already settled.
  const reopenForAutomaticTurn = (turn: ThreadTurn): void => {
    if (turn.origin !== "agent" && turn.origin !== "system") return;
    const delegation = readDelegationByChildThreadId(db, turn.threadId);
    if (delegation === null || !isReopenable(delegation)) return;
    const reopened = reopenDelegationRow(db, delegation);
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: reopened });
  };

  return { resettleFollowUpTurn, messageDelegation, reopenForAutomaticTurn };
};
