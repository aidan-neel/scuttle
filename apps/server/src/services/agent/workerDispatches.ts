import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import { readThreadById } from "../threadStore.ts";
import { listActiveWorkers, readIssueByIdOnly } from "./agentWorkStore.ts";

/** Long enough to cover a restart or a compaction, short enough that a later repeat is deliberate. */
const REPEAT_WINDOW_MS = 10 * 60_000;

export interface DispatchRequest {
  readonly parentThreadId: string;
  readonly title: string;
  readonly brief: string;
  /** Starts one worker per panel or council seat, each with its seat added to the title. */
  readonly seats: boolean;
  /** The linked machine it targets, or null for this one. */
  readonly environmentId: string | null;
  readonly projectId?: string | undefined;
  readonly issueId?: string | undefined;
  readonly allowSecondWorker?: boolean | undefined;
}

export interface PendingDispatch {
  readonly request: DispatchRequest;
  readonly startedAt: string;
  readonly result: Promise<unknown>;
}

// A dispatch outlives the turn that made it, but has no row until its worker is created.
const pendingByDatabase = new WeakMap<Database, Set<PendingDispatch>>();

const isSameRequest = (a: DispatchRequest, b: DispatchRequest) =>
  a.parentThreadId === b.parentThreadId &&
  a.title.trim() === b.title.trim() &&
  a.brief.trim() === b.brief.trim() &&
  a.seats === b.seats &&
  a.environmentId === b.environmentId &&
  a.projectId === b.projectId &&
  a.issueId === b.issueId &&
  a.allowSecondWorker === b.allowSecondWorker;

/** Scuttle appends these to the brief of a remote worker with an issue, and of an automation fix. */
const APPENDED_SECTIONS = ["\n\nIssue ", "\nRequired verification: "];

const isBriefOf = (stored: string, brief: string) =>
  stored.trim() === brief.trim() ||
  APPENDED_SECTIONS.some((section) => stored.startsWith(brief + section));

const pointsElsewhere = (db: Database, worker: AgentDelegation, request: DispatchRequest) => {
  if ((worker.remote?.environment.id ?? null) !== request.environmentId) return true;
  if (request.issueId !== undefined) {
    const linked = worker.issueId ? readIssueByIdOnly(db, worker.issueId) : null;
    if (linked?.id !== request.issueId && linked?.key !== request.issueId.trim().toUpperCase())
      return true;
  }
  if (worker.remote || request.projectId === undefined) return false;
  return readThreadById(db, worker.childThreadId)?.projectId !== request.projectId;
};

const isWorkerFor = (worker: AgentDelegation, request: DispatchRequest) =>
  worker.parentThreadId === request.parentThreadId &&
  (request.seats
    ? worker.title.startsWith(`${request.title} (`)
    : worker.title.trim() === request.title.trim()) &&
  isBriefOf(worker.brief, request.brief);

export const findPendingDispatch = (
  db: Database,
  request: DispatchRequest,
): PendingDispatch | undefined =>
  [...(pendingByDatabase.get(db) ?? [])].find((pending) => isSameRequest(pending.request, request));

/** The unsettled worker an accidental repeat of `request` would duplicate. */
export const findRepeatedWorker = (
  db: Database,
  request: DispatchRequest,
): AgentDelegation | undefined => {
  const since = new Date(Date.now() - REPEAT_WINDOW_MS).toISOString();
  return listActiveWorkers(db, { parentThreadId: request.parentThreadId }).find(
    (worker) =>
      worker.createdAt >= since &&
      isWorkerFor(worker, request) &&
      !pointsElsewhere(db, worker, request),
  );
};

/** Dispatches of a thread whose worker has no row yet. */
export const listUncreatedDispatches = (
  db: Database,
  parentThreadId: string,
): ReadonlyArray<PendingDispatch> => {
  const pending = [...(pendingByDatabase.get(db) ?? [])].filter(
    ({ request }) => request.parentThreadId === parentThreadId,
  );
  if (pending.length === 0) return [];

  const workers = listActiveWorkers(db, { parentThreadId });
  return pending.filter(
    ({ request, startedAt }) =>
      !workers.some((worker) => worker.createdAt >= startedAt && isWorkerFor(worker, request)),
  );
};

export const trackDispatch = <A>(
  db: Database,
  request: DispatchRequest,
  start: () => Promise<A>,
): Promise<A> => {
  const pending = pendingByDatabase.get(db) ?? new Set<PendingDispatch>();
  pendingByDatabase.set(db, pending);
  const startedAt = new Date().toISOString();
  const result = start();
  const dispatch = { request, startedAt, result };
  pending.add(dispatch);
  return result.finally(() => pending.delete(dispatch));
};
