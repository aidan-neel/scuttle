import type { Database } from "bun:sqlite";
import type { TurnId } from "@scuttle/shared/ids";
import { ProviderQuotaError } from "../providers/quotaError.ts";

/** A worker's fallback and a thread's failover each act on the same failed turn once. */
type QuotaFailureReader = "worker" | "thread";

const failuresByDb = new WeakMap<Database, Record<QuotaFailureReader, Set<TurnId>>>();

/** Call before the turn settles, since a settled turn only keeps its error's text. */
export const noteQuotaFailure = (db: Database, turnId: TurnId, cause: unknown): void => {
  if (!(cause instanceof ProviderQuotaError)) return;
  const failures = failuresByDb.get(db) ?? { worker: new Set(), thread: new Set() };
  failures.worker.add(turnId);
  failures.thread.add(turnId);
  failuresByDb.set(db, failures);
};

/** True once per reader for a turn that failed because its provider ran out of quota. */
export const takeQuotaFailure = (
  db: Database,
  turnId: TurnId,
  reader: QuotaFailureReader,
): boolean => failuresByDb.get(db)?.[reader].delete(turnId) ?? false;
