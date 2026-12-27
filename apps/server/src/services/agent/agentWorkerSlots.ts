import type { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import { countActiveDelegations } from "./agentWorkStore.ts";
import { countHeldWorkers } from "./workerHold.ts";
import { AgentServiceError } from "./errors.ts";

/** One worker's place under the limit, held until its delegation row counts in its stead. */
export interface WorkerSlot {
  readonly reason: "cap" | "cpu" | "memory" | null;
  readonly release: () => void;
}

interface WorkerClaim<T> {
  readonly item: T;
  readonly slot: WorkerSlot;
}

export interface WorkerSlots {
  readonly resetWait: () => void;
  readonly admission: () => WorkerSlot["reason"] | "fallback";
  readonly withSlots: <T, A, E, R>(
    items: ReadonlyArray<T>,
    use: (claims: ReadonlyArray<WorkerClaim<T>>) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | AgentServiceError, R>;
  readonly withSlot: <A, E, R>(
    use: (slot: WorkerSlot) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | AgentServiceError, R>;
  readonly requireFree: () => Effect.Effect<void, AgentServiceError>;
}

export const makeWorkerSlots = (
  db: Database,
  limit: () => number | null,
  workerBlock: () => "memory" | "cpu" | null,
  now = () => Date.now(),
): WorkerSlots => {
  let reserved = 0;
  let idleSince: number | null = null;
  const occupied = () => countActiveDelegations(db) - countHeldWorkers(db) + reserved;
  const available = (fromQueue: boolean) => {
    const pressure = workerBlock();
    const cap = limit();
    const active = occupied();
    if (!pressure || active > 0) idleSince = null;
    else if (fromQueue) idleSince ??= now();
    if (fromQueue && idleSince !== null && now() - idleSince >= 120_000) {
      idleSince = null;
      return "fallback";
    }
    if (pressure) return pressure;
    if (cap !== null && active >= cap) return "cap";
    if (
      !fromQueue &&
      db
        .query(
          "SELECT 1 FROM agent_delegations WHERE environment_id IS NULL AND status='queued' LIMIT 1",
        )
        .get()
    )
      return "cap";
    return null;
  };
  const takeSlot = (): WorkerSlot => {
    const block = available(false);
    let held = block === null;
    if (held) reserved++;
    return {
      reason: block === "fallback" ? null : block,
      release: () => {
        if (held) reserved--;
        held = false;
      },
    };
  };

  return {
    resetWait: () => {
      idleSince = null;
    },
    admission: () => available(true),
    withSlot: (use) =>
      Effect.acquireUseRelease(Effect.sync(takeSlot), use, (slot) => Effect.sync(slot.release)),
    withSlots: (items, use) =>
      Effect.acquireUseRelease(
        Effect.sync(() => items.map((item) => ({ item, slot: takeSlot() }))),
        use,
        (claims) =>
          Effect.sync(() => {
            for (const { slot } of claims) slot.release();
          }),
      ),
    requireFree: () =>
      Effect.suspend(() => {
        const block = available(false);
        if (!block) return Effect.void;
        return Effect.fail(
          new AgentServiceError({
            reason: "rejected",
            detail:
              block === "cap"
                ? `Scuttle already runs ${occupied()} of at most ${limit()} workers or has workers queued.`
                : `Host ${block === "cpu" ? "CPU" : block} pressure is critical.`,
          }),
        );
      }),
  };
};
