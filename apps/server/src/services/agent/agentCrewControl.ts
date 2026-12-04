import type { Database } from "bun:sqlite";
import {
  type ActivityItem,
  type AgentDelegation,
  type CrewApproval,
  isActiveDelegationStatus,
} from "@scuttle/contracts";
import type { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { CrewLimits } from "../../serverLimits.ts";
import type * as EventBus from "../EventBus.ts";
import type * as ThreadService from "../ThreadService.ts";
import { checkParentControl } from "../antigravityOrchestration.ts";
import { logRuntimeEvent } from "../runtimeLog.ts";
import { type ApprovalRow, rowToApproval } from "../turnQueries.ts";
import type { makeAgentBounceOps } from "./agentBounceOps.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import {
  exhaustedBudget,
  exhaustedCrewBudget,
  overrunBudget,
  readWorkerUsage,
} from "./agentBudget.ts";
import { listActiveDescendants } from "./agentCrew.ts";
import { advanceLinkedIssue } from "./agentIssueTransitions.ts";
import { readAgentById } from "./agentStore.ts";
import {
  readActiveDelegationByChildThread,
  readDelegationByDelegationId,
  updateDelegationRow,
} from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";

export const STEER_PREFIX = "Message from your parent while you work:";

export const STOP_ALL_REASON = "The user stopped these workers with Stop all.";

const workerLabel = (worker: AgentDelegation) =>
  worker.key === undefined ? `"${worker.title}"` : `${worker.key} ("${worker.title}")`;

export const stopAllNote = (stopped: ReadonlyArray<AgentDelegation>): string =>
  [
    `Scuttle note: the user pressed Stop all, which canceled ${stopped.map(workerLabel).join(", ")}. The user did not stop you.`,
    "Leave their work unless the user asks for it again. To pick one back up, resume it with scuttle_task_message instead of delegating a new worker.",
    "Tell the user in one short line which workers stopped.",
  ].join("\n");

type WorkerEnd =
  | { readonly status: "canceled"; readonly reason?: string | undefined }
  | { readonly status: "failed"; readonly reason: string };

const rejected = (detail: string) => new AgentServiceError({ reason: "rejected", detail });

const notFound = (delegationId: string) =>
  new AgentServiceError({
    reason: "not-found",
    detail: `Delegation "${delegationId}" was not found.`,
  });

export const makeCrewControl = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threads: ThreadService.ThreadService["Service"];
  readonly bounceOps: Pick<ReturnType<typeof makeAgentBounceOps>, "cancelForDelegation">;
  readonly limits: CrewLimits;
  readonly delegationLeftActive: (parentThreadId: ThreadId) => void;
  readonly silenceWakeup: (threadId: ThreadId) => void;
  readonly noteStoppedWorkers: (threadId: ThreadId, note: string) => void;
}) => {
  const { db, eventBus, threads, bounceOps, limits, delegationLeftActive } = deps;

  const endOne = Effect.fn("AgentService.endWorker")(function* (
    existing: AgentDelegation,
    end: WorkerEnd,
  ) {
    bounceOps.cancelForDelegation(existing.id, "Delegation canceled.", {
      restoreDelegation: false,
      ...(end.reason ? { answer: end.reason } : {}),
    });
    yield* threads.interrupt(existing.childThreadId).pipe(Effect.ignore);
    const latest = readDelegationByDelegationId(db, existing.id) ?? existing;
    if (!isActiveDelegationStatus(latest.status)) return latest;
    const resultSummary =
      end.status === "failed"
        ? `Scuttle stopped this worker because ${end.reason}.`
        : (latest.resultSummary ?? (end.reason ? `Canceled: ${end.reason}` : "Canceled by user."));
    const ended: AgentDelegation = {
      ...latest,
      status: end.status,
      resultSummary,
      completedAt: new Date().toISOString(),
    };
    db.transaction(() => {
      updateDelegationRow(db, ended);
      delegationLeftActive(existing.parentThreadId);
    })();
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: ended });
    advanceLinkedIssue(db, eventBus, ended);
    if (existing.agentId) {
      const refreshed = readAgentById(db, existing.agentId);
      if (refreshed) eventBus.publishSync({ kind: "agent.upserted", agent: refreshed });
    }
    return ended;
  });

  const endWithCrew = Effect.fn("AgentService.endWorkerWithCrew")(function* (
    existing: AgentDelegation,
    end: WorkerEnd,
  ) {
    const ended = yield* endOne(existing, end);
    const nestedReason = `Parent worker ${existing.key ?? existing.id} stopped.`;
    for (const nested of listActiveDescendants(db, existing.childThreadId))
      yield* endOne(nested, { status: "canceled", reason: end.reason ?? nestedReason });
    return ended;
  });

  const cancelExisting = (existing: AgentDelegation, reason?: string) =>
    endWithCrew(existing, { status: "canceled", reason });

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
    for (const worker of workers)
      stopped.push(yield* endOne(worker, { status: "canceled", reason }));
    deps.silenceWakeup(threadId);
    yield* threads.interrupt(threadId).pipe(Effect.mapError((err) => rejected(err.message)));
    return stopped;
  });

  const stopWorkers = Effect.fn("AgentService.stopWorkers")(function* (threadId: ThreadId) {
    const stopped: AgentDelegation[] = [];
    for (const worker of listActiveDescendants(db, threadId))
      stopped.push(yield* endOne(worker, { status: "canceled", reason: STOP_ALL_REASON }));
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

  const admitRun = (delegation: AgentDelegation): string | null =>
    exhaustedBudget(delegation.budget, readWorkerUsage(db, delegation.childThreadId)) ??
    exhaustedCrewBudget(db, delegation.parentThreadId, limits);

  const stopForBudget = (delegation: AgentDelegation, why: string) =>
    endWithCrew(delegation, { status: "failed", reason: why });

  const handleActivity = (activity: ActivityItem): void => {
    if (activity.status !== "running" || activity.kind === "thinking") return;
    if (activity.kind === "compaction") return;
    const delegation = readActiveDelegationByChildThread(db, activity.threadId);
    if (delegation?.status !== "running" || delegation.budget?.maxTurns == null) return;
    const why = overrunBudget(delegation.budget, readWorkerUsage(db, activity.threadId));
    if (why !== null) Effect.runFork(stopForBudget(delegation, why).pipe(Effect.ignore));
  };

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
        `Worker ${label} is queued to resume after a restart and has no running turn yet. Steer it once it runs, or cancel it.`,
      );
    if (delegation.status !== "running" || !hasRunningTurnOnThread(db, delegation.childThreadId))
      return yield* rejected(
        `Worker ${label} is not running a turn. Use scuttle_task_message to send a settled worker a follow-up.`,
      );
    const overBudget = admitRun(delegation);
    if (overBudget !== null)
      return yield* rejected(`Worker ${label} cannot take more work because ${overBudget}.`);
    const turn = yield* threads
      .steerRun(delegation.childThreadId, {
        prompt: `${STEER_PREFIX}\n\n${message}`,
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
    return rows.flatMap((row) => {
      const worker = workers.get(row.thread_id);
      if (!worker) return [];
      return [
        {
          approval: rowToApproval(row),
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
    admitRun,
    stopForBudget,
    handleActivity,
    steerDelegation,
    listCrewApprovals,
  };
};

export type CrewControl = ReturnType<typeof makeCrewControl>;
