import { clearDispatch } from "./workerQueueStore.ts";
import type { Database } from "bun:sqlite";
import {
  type AgentDelegation,
  type CrewApproval,
  isActiveDelegationStatus,
} from "@scuttle/contracts";
import { formatParentSteer } from "@scuttle/shared/crewSteer";
import type { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readRemoteMirror } from "../environment/remote/remoteDelegationStore.ts";
import type * as EventBus from "../EventBus.ts";
import type * as ThreadService from "../ThreadService.ts";
import { checkParentControl } from "../antigravityOrchestration.ts";
import { logRuntimeEvent } from "../runtimeLog.ts";
import { publishQueue } from "../threadQueueDispatch.ts";
import { type ApprovalRow, rowToApproval } from "../turnQueries.ts";
import type { makeAgentBounceOps } from "./agentBounceOps.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { listActiveDescendants } from "./agentCrew.ts";
import { advanceLinkedIssue } from "./agentIssueTransitions.ts";
import { readAgentById } from "./agentStore.ts";
import { readDelegationByDelegationId, updateDelegationRow } from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";
import { dropQueuedMessages } from "./workerDelivery.ts";

export const STOP_ALL_REASON = "The user stopped these workers with Stop all.";

const workerLabel = (worker: AgentDelegation) =>
  worker.key === undefined ? `"${worker.title}"` : `${worker.key} ("${worker.title}")`;

export const stopAllNote = (stopped: ReadonlyArray<AgentDelegation>): string =>
  [
    `Scuttle note: the user pressed Stop all, which canceled ${stopped.map(workerLabel).join(", ")}. The user did not stop you.`,
    "Leave their work unless the user asks for it again. To pick one back up, resume it with scuttle_task_message instead of delegating a new worker.",
    "Tell the user in one short line which workers stopped.",
  ].join("\n");

const rejected = (detail: string) => new AgentServiceError({ reason: "rejected", detail });

const notFound = (delegationId: string) =>
  new AgentServiceError({
    reason: "not-found",
    detail: `Delegation "${delegationId}" was not found.`,
  });

export const makeCrewControl = (deps: {
  readonly cancelStartup: (threadId: ThreadId) => Effect.Effect<void>;
  readonly db: Database;
  readonly cancelRemoteTask: (
    existing: AgentDelegation,
    reason?: string,
  ) => Effect.Effect<AgentDelegation>;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threads: ThreadService.ThreadService["Service"];
  readonly bounceOps: Pick<ReturnType<typeof makeAgentBounceOps>, "cancelForDelegation">;
  readonly delegationLeftActive: (parentThreadId: ThreadId) => void;
  readonly silenceWakeup: (threadId: ThreadId) => void;
  readonly noteStoppedWorkers: (threadId: ThreadId, note: string) => void;
}) => {
  const { db, eventBus, threads, bounceOps, delegationLeftActive } = deps;

  const endOne = Effect.fn("AgentService.endWorker")(function* (
    existing: AgentDelegation,
    reason?: string,
  ) {
    if (existing.remote) return yield* deps.cancelRemoteTask(existing, reason);

    bounceOps.cancelForDelegation(existing.id, "Delegation canceled.", {
      restoreDelegation: false,
      ...(reason ? { answer: reason } : {}),
    });
    // A stopped run starts the next queued message, so they go before the stop.
    const dropped = dropQueuedMessages(db, existing.childThreadId);
    if (existing.status !== "queued") {
      yield* deps.cancelStartup(existing.childThreadId);
      yield* threads.interrupt(existing.childThreadId).pipe(Effect.ignore);
    }
    const latest = readDelegationByDelegationId(db, existing.id) ?? existing;
    const publishDropped = () => {
      if (dropped) publishQueue(db, eventBus, existing.childThreadId);
    };
    if (!isActiveDelegationStatus(latest.status)) {
      publishDropped();
      return latest;
    }
    const resultSummary =
      latest.resultSummary ?? (reason ? `Canceled: ${reason}` : "Canceled by user.");
    const { queue: _queue, ...rest } = latest;
    const ended: AgentDelegation = {
      ...rest,
      status: "canceled",
      starting: false,
      resultSummary,
      completedAt: new Date().toISOString(),
    };
    db.transaction(() => {
      if (latest.status === "queued") clearDispatch(db, latest.id);
      updateDelegationRow(db, ended);
      delegationLeftActive(existing.parentThreadId);
    })();
    publishDropped();
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: ended });
    advanceLinkedIssue(db, eventBus, ended);
    if (existing.agentId) {
      const refreshed = readAgentById(db, existing.agentId);
      if (refreshed) eventBus.publishSync({ kind: "agent.upserted", agent: refreshed });
    }
    return ended;
  });

  const cancelExisting = Effect.fn("AgentService.cancelWorkerWithCrew")(function* (
    existing: AgentDelegation,
    reason?: string,
  ) {
    const ended = yield* endOne(existing, reason);
    const nestedReason = `Parent worker ${existing.key ?? existing.id} stopped.`;
    for (const nested of listActiveDescendants(db, existing.childThreadId))
      yield* endOne(nested, reason ?? nestedReason);
    return ended;
  });

  const cancelById = Effect.fn("AgentService.cancelDelegationById")(function* (
    delegationId: AgentDelegationId,
    reason?: string,
  ) {
    const existing = readDelegationByDelegationId(db, delegationId);
    if (!existing) return yield* notFound(delegationId);
    return yield* cancelExisting(existing, reason);
  });

  const stopThread = Effect.fn("AgentService.stopThread")(function* (threadId: ThreadId) {
    const workers = listActiveDescendants(db, threadId);
    const reason = "The user stopped the thread that started this worker.";
    const stopped: AgentDelegation[] = [];
    for (const worker of workers) stopped.push(yield* endOne(worker, reason));
    deps.silenceWakeup(threadId);
    yield* threads.interrupt(threadId).pipe(Effect.mapError((err) => rejected(err.message)));
    return stopped;
  });

  const stopWorkers = Effect.fn("AgentService.stopWorkers")(function* (threadId: ThreadId) {
    const stopped: AgentDelegation[] = [];
    for (const worker of listActiveDescendants(db, threadId))
      stopped.push(yield* endOne(worker, STOP_ALL_REASON));
    const delegationIds = stopped
      .filter((worker) => worker.status === "canceled")
      .map((worker) => worker.id);
    logRuntimeEvent({
      event: "workers.stopped",
      threadId,
      stoppedCount: delegationIds.length,
      delegationIds,
    });

    if (stopped.length > 0) deps.noteStoppedWorkers(threadId, stopAllNote(stopped));
    return stopped;
  });

  const steerDelegation = Effect.fn("AgentService.steerDelegation")(function* (
    delegationId: AgentDelegationId,
    message: string,
  ) {
    const delegation = readDelegationByDelegationId(db, delegationId);
    if (!delegation) return yield* notFound(delegationId);
    const label = delegation.key ?? delegation.id;
    const blocked = checkParentControl(db, delegation, "steering a worker");
    if (blocked !== null) return yield* rejected(blocked);
    if (delegation.status === "waiting_parent")
      return yield* rejected(
        `Worker ${label} is blocked on a question. Reply with scuttle_task_answer.`,
      );
    if (delegation.status === "queued")
      return yield* rejected(
        `Worker ${label} is queued to ${delegation.queue?.reason === "restart" ? "resume" : "start"} automatically. Steer it once it runs, or cancel it.`,
      );
    if (delegation.status !== "running" || !hasRunningTurnOnThread(db, delegation.childThreadId))
      return yield* rejected(
        `Worker ${label} is not running a turn. Use scuttle_task_message to send a settled worker a follow-up.`,
      );
    const turn = yield* threads
      .steerRun(delegation.childThreadId, {
        prompt: formatParentSteer(message),
        origin: "agent",
      })
      .pipe(Effect.mapError((err) => rejected(err.message)));
    return {
      delegation: readDelegationByDelegationId(db, delegationId) ?? delegation,
      turnId: turn.id,
    };
  });

  const listCrewApprovals = (threadId: ThreadId): ReadonlyArray<CrewApproval> => {
    const workers = new Map<string, AgentDelegation>(
      listActiveDescendants(db, threadId).map((d) => [d.childThreadId, d]),
    );
    if (workers.size === 0) return [];
    const ids = [...workers.keys()];
    const rows = db
      .query<ApprovalRow, string[]>(
        `SELECT * FROM approvals WHERE status = 'pending' AND thread_id IN (${ids.map(() => "?").join(", ")}) ORDER BY created_at ASC`,
      )
      .all(...ids);
    const remote = [...workers.values()].flatMap((worker) =>
      worker.remote
        ? (readRemoteMirror(db, worker.id)?.approvals ?? []).map((approval) => ({
            ...approval,
            threadId: worker.childThreadId,
          }))
        : [],
    );

    return [...rows.map(rowToApproval), ...remote]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .flatMap((approval) => {
        const worker = workers.get(approval.threadId);
        if (!worker) return [];
        return [
          {
            approval,
            delegationId: worker.id,
            childThreadId: worker.childThreadId,
            ...(worker.key !== undefined ? { key: worker.key } : {}),
            title: worker.title,
          },
        ];
      });
  };

  return {
    cancelExisting,
    cancelById,
    stopThread,
    stopWorkers,
    steerDelegation,
    listCrewApprovals,
  };
};

export type CrewControl = ReturnType<typeof makeCrewControl>;
