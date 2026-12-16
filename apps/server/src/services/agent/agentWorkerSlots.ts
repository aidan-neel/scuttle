import type { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import { countActiveDelegations } from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";

/** One worker's place under the limit, held until its delegation row counts in its stead. */
export interface WorkerSlot {
  readonly release: () => void;
}

interface WorkerClaim<T> {
  readonly item: T;
  readonly slot: WorkerSlot;
}

export interface WorkerSlots {
  /** Claims one slot per item, or none of them when they do not all fit. */
  readonly withSlots: <T, A, E, R>(
    items: ReadonlyArray<T>,
    use: (claims: ReadonlyArray<WorkerClaim<T>>) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | AgentServiceError, R>;
  readonly withSlot: <A, E, R>(
    use: (slot: WorkerSlot) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | AgentServiceError, R>;
  readonly requireFree: () => Effect.Effect<void, AgentServiceError>;
}

const limitMessage = (active: number, limit: number, wanted: number): string => {
  const free = Math.max(0, limit - active);
  const ask =
    wanted === 1
      ? "so this one did not start"
      : `so this call for ${wanted} workers started none of them (${free} free)`;
  return `Scuttle already runs ${active} of at most ${limit} workers, ${ask}. If you have workers running, end your turn: Scuttle wakes you when one settles, and you can try again then. Otherwise do the work here, or cancel a worker you no longer need. To raise the limit, the user sets SCUTTLE_MAX_ACTIVE_WORKERS and restarts Scuttle.`;
};

export const makeWorkerSlots = (
  db: Database,
  limit: number | null,
  workerBlock: () => string | null,
): WorkerSlots => {
  let reserved = 0;

  const limitReached = (wanted: number): AgentServiceError | null => {
    const pressure = workerBlock();
    if (pressure) return new AgentServiceError({ reason: "rejected", detail: pressure });
    if (limit === null) return null;

    const active = countActiveDelegations(db) + reserved;
    return active + wanted <= limit
      ? null
      : new AgentServiceError({ reason: "rejected", detail: limitMessage(active, limit, wanted) });
  };

  const takeSlot = (): WorkerSlot => {
    reserved += 1;
    let held = true;
    return {
      release: () => {
        if (held) reserved -= 1;
        held = false;
      },
    };
  };

  // The check and the reservation are one step, so concurrent calls cannot both take the last slot.
  const reserve = <A>(count: number, take: () => A) =>
    Effect.suspend(() => {
      const error = limitReached(count);
      return error === null ? Effect.succeed(take()) : Effect.fail(error);
    });

  return {
    withSlot: (use) =>
      Effect.acquireUseRelease(reserve(1, takeSlot), use, (slot) => Effect.sync(slot.release)),
    withSlots: (items, use) =>
      Effect.acquireUseRelease(
        reserve(items.length, () => items.map((item) => ({ item, slot: takeSlot() }))),
        use,
        (claims) =>
          Effect.sync(() => {
            for (const { slot } of claims) slot.release();
          }),
      ),
    requireFree: () => reserve(1, () => undefined),
  };
};
