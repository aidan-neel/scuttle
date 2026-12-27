import type { Database } from "bun:sqlite";
import type { TurnId } from "@scuttle/shared/ids";
import { ProviderQuotaError } from "../providers/quotaError.ts";

const failuresByDb = new WeakMap<Database, Set<TurnId>>();

/** Call before the turn settles, since a settled turn only keeps its error's text. */
export const noteQuotaFailure = (db: Database, turnId: TurnId, cause: unknown): void => {
  if (!(cause instanceof ProviderQuotaError)) return;
  const failures = failuresByDb.get(db) ?? new Set();
  failuresByDb.set(db, failures.add(turnId));
};

/** True once for a turn that failed because its provider ran out of quota. */
export const takeQuotaFailure = (db: Database, turnId: TurnId): boolean =>
  failuresByDb.get(db)?.delete(turnId) ?? false;
