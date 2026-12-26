import type { Database } from "bun:sqlite";
import { type AgentIssue, type AgentModelRole, isMultiSeatRole } from "@scuttle/contracts";
import type { AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { crewLine, isActiveDelegation } from "./agentCrew.ts";
import { formatDelegationMention, listDelegationsByIssue } from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";

interface JoinRequest {
  readonly role?: AgentModelRole | undefined;
  readonly shareWorktreeWith?: string | undefined;
  readonly allowSecondWorker?: boolean | undefined;
}

interface IssueDispatch extends JoinRequest {
  readonly parentThreadId: ThreadId;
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
const joinsOnPurpose = (dispatch: JoinRequest): boolean =>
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
 * Dispatches for one issue take turns in the order they arrive, so the second of two at the same
 * moment sees the first one's worker. `dispatch` has to cover any slow preparation too: a wait
 * before the turn is taken would let a later dispatch overtake.
 */
export const inIssueOrder = <A, E, R>(
  db: Database,
  request: JoinRequest & { readonly issueId?: AgentIssueId | undefined },
  dispatch: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  request.issueId === undefined || joinsOnPurpose(request)
    ? dispatch
    : lockFor(db, request.issueId).withPermit(dispatch);

/** Fails when the issue already has a queued or running worker. Call it within `inIssueOrder`. */
export const refuseSecondWorker = (
  db: Database,
  issue: AgentIssue | null,
  request: IssueDispatch,
): Effect.Effect<void, AgentServiceError> =>
  Effect.suspend(() => {
    if (issue === null || joinsOnPurpose(request)) return Effect.void;
    const worker = findIssueWorker(db, issue, request.parentThreadId);
    if (worker === undefined) return Effect.void;

    return Effect.fail(
      new AgentServiceError({
        reason: "conflict",
        detail: `${formatDelegationMention(worker)} is already ${worker.status} for issue ${issue.key}, so no new worker was started. To start a second one on purpose, pass allowSecondWorker: true.`,
        existingWorkerId: worker.id,
      }),
    );
  });
