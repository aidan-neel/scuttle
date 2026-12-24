import type { Database } from "bun:sqlite";
import {
  type AgentDelegation,
  isActiveDelegationStatus,
  type ServerPushEvent,
  type Thread,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { readDelegationByChildThreadId } from "../agent/agentWorkStore.ts";
import { readThreadById } from "../threadStore.ts";
import type { DevServerOwners } from "./devServerRecord.ts";

/** A thread that finished for good. `at` is null when it no longer exists. */
export interface FinishedThread {
  readonly threadId: ThreadId;
  readonly at: string | null;
}

const fromThread = (thread: Thread): FinishedThread | null =>
  thread.archivedAt === undefined ? null : { threadId: thread.id, at: thread.archivedAt };

const fromDelegation = (delegation: AgentDelegation): FinishedThread | null =>
  isActiveDelegationStatus(delegation.status)
    ? null
    : { threadId: delegation.childThreadId, at: delegation.completedAt ?? null };

/** Going idle between turns is not finishing, so a persistent agent's own thread keeps its servers. */
export const finishedThreadOf = (event: ServerPushEvent): FinishedThread | null => {
  switch (event.kind) {
    case "thread.deleted":
      return { threadId: event.threadId, at: null };
    case "thread.upserted":
      return fromThread(event.thread);
    case "agent.delegation.upserted":
      return fromDelegation(event.delegation);
    default:
      return null;
  }
};

/** Drops the owner unless it took the server after it finished, as a settled worker the user messages does. */
export const releaseOwner = (owners: DevServerOwners, finished: FinishedThread): boolean => {
  const since = owners.get(finished.threadId);
  if (since === undefined) return false;
  if (finished.at !== null && Date.parse(finished.at) < Date.parse(since)) return false;

  return owners.delete(finished.threadId);
};

/** The threads among `owners` that finished while Scuttle was not running to see it. */
export const finishedOwners = (
  db: Database,
  owners: DevServerOwners,
): ReadonlyArray<FinishedThread> =>
  [...owners.keys()].flatMap((threadId) => {
    if (threadId === null) return [];

    const thread = readThreadById(db, threadId);
    if (thread === null) return [{ threadId, at: null }];

    const delegation = readDelegationByChildThreadId(db, threadId);
    return [fromThread(thread), delegation ? fromDelegation(delegation) : null].filter(
      (finished) => finished !== null,
    );
  });
