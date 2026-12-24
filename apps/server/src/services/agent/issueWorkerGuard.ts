import type { Database } from "bun:sqlite";
import { type AgentIssue, type AgentModelRole, isMultiSeatRole } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { crewLine, isActiveDelegation } from "./agentCrew.ts";
import { formatDelegationMention, listDelegationsByIssue } from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";

interface IssueDispatch {
  readonly parentThreadId: ThreadId;
  readonly role?: AgentModelRole | undefined;
  readonly shareWorktreeWith?: string | undefined;
  readonly allowSecondWorker?: boolean | undefined;
}

const locks = new WeakMap<Database, Map<string, Semaphore.Semaphore>>();

const lockFor = (db: Database, issueId: string): Semaphore.Semaphore => {
  const byIssue = locks.get(db) ?? new Map<string, Semaphore.Semaphore>();
  locks.set(db, byIssue);
  const lock = byIssue.get(issueId) ?? Semaphore.makeUnsafe(1);
  byIssue.set(issueId, lock);
  return lock;
};

/** Reviewers, panel seats and workers in a shared worktree join an issue's worker on purpose. */
const joinsOnPurpose = (dispatch: IssueDispatch): boolean =>
  dispatch.allowSecondWorker === true ||
  dispatch.shareWorktreeWith !== undefined ||
  dispatch.role === "review" ||
  isMultiSeatRole(dispatch.role);

const findIssueWorker = (db: Database, issue: AgentIssue, parentThreadId: ThreadId) => {
  // A worker that splits up its own issue is not a duplicate of itself.
  const above = crewLine(db, parentThreadId);
  return listDelegationsByIssue(db, issue.id).find(
    (worker) => isActiveDelegation(worker) && !above.has(worker.childThreadId),
  );
};

/**
 * Runs `start` unless the issue already has a queued or running worker. Dispatches for one issue
 * take turns, so the second of two at the same moment sees the first one's worker.
 */
export const startIssueWorkerOnce = <A, E, R>(
  db: Database,
  issue: AgentIssue | null,
  dispatch: IssueDispatch,
  start: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | AgentServiceError, R> => {
  if (issue === null || joinsOnPurpose(dispatch)) return start;

  const startIfFree = Effect.suspend((): Effect.Effect<A, E | AgentServiceError, R> => {
    const worker = findIssueWorker(db, issue, dispatch.parentThreadId);
    if (worker === undefined) return start;

    return Effect.fail(
      new AgentServiceError({
        reason: "conflict",
        detail: `${formatDelegationMention(worker)} is already ${worker.status} for issue ${issue.key}, so no new worker was started. To start a second one on purpose, pass allowSecondWorker: true.`,
        existingWorkerId: worker.id,
      }),
    );
  });
  return lockFor(db, issue.id).withPermit(startIfFree);
};
