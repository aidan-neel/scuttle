import type { Database } from "bun:sqlite";
import type { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import { isInboundParentThread } from "../environment/remote/inboundParents.ts";
import type * as EventBus from "../EventBus.ts";
import { logRuntimeEvent } from "../runtimeLog.ts";
import { readThreadById, readTurnsForThread } from "../threadStore.ts";
import { extractPrFromText, settleChildDelegationOutcome } from "./agentBounceDispatcher.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { RESTART_ERROR } from "./agentMaintenanceStore.ts";
import type { SettleWorker } from "./agentWorkerSettle.ts";
import { hasActiveDelegations, readDelegationByDelegationId } from "./agentWorkStore.ts";
import { expectsVerification } from "./completionCheck.ts";
import { oweWakeup } from "./owedWakeupStore.ts";

export const makeRestartReconciler = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly awaitsWorkers: (threadId: ThreadId) => boolean;
  readonly settleWorker: SettleWorker;
}) => {
  const { db, eventBus, awaitsWorkers, settleWorker } = deps;
  const pendingVerification: AgentDelegationId[] = [];

  const readSettledCandidate = (id: AgentDelegationId) => {
    const delegation = readDelegationByDelegationId(db, id);
    if (delegation?.status !== "running" || hasRunningTurnOnThread(db, delegation.childThreadId)) {
      return null;
    }
    const thread = readThreadById(db, delegation.childThreadId);
    const lastTurn = thread
      ? readTurnsForThread(db, thread).findLast((turn) => turn.origin !== "bounce")
      : undefined;
    if (!lastTurn || lastTurn.status === "running") return null;
    if (lastTurn.status === "interrupted" && lastTurn.error === RESTART_ERROR) return null;
    return { delegation, lastTurn, status: lastTurn.status };
  };

  const reconcileAtStartup = (ids: ReadonlyArray<AgentDelegationId>): void => {
    for (const id of ids) {
      const candidate = readSettledCandidate(id);
      if (!candidate) continue;
      const { delegation, lastTurn, status } = candidate;
      if (status === "completed" && awaitsWorkers(delegation.childThreadId)) {
        if (
          !hasActiveDelegations(db, delegation.childThreadId) &&
          !isInboundParentThread(db, delegation.childThreadId)
        ) {
          oweWakeup(db, delegation.childThreadId);
        }
        continue;
      }
      const prUrl = extractPrFromText(lastTurn.assistantMessage).url;
      if (status === "completed" && expectsVerification(delegation, prUrl)) {
        pendingVerification.push(id);
        continue;
      }
      settleChildDelegationOutcome(db, eventBus, lastTurn, delegation, (parentThreadId) => {
        if (!isInboundParentThread(db, parentThreadId)) oweWakeup(db, parentThreadId);
      });
      logRuntimeEvent({
        event: "worker.reconciled",
        threadId: delegation.childThreadId,
        delegationId: delegation.id,
        status,
      });
    }
  };

  const settlePendingAfterRestart = (): void => {
    const ids = pendingVerification.splice(0);
    for (const id of ids) {
      const candidate = readSettledCandidate(id);
      if (!candidate) continue;
      const { delegation, lastTurn, status } = candidate;
      if (status === "completed" && awaitsWorkers(delegation.childThreadId)) continue;
      settleWorker(lastTurn, delegation);
      logRuntimeEvent({
        event: "worker.reconciled",
        threadId: delegation.childThreadId,
        delegationId: delegation.id,
        status,
      });
    }
  };

  return { reconcileAtStartup, settlePendingAfterRestart };
};
