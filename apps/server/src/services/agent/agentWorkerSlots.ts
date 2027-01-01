import type { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import type { ThreadId } from "@scuttle/shared/ids";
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
  readonly admission: (parentThreadId: ThreadId) => WorkerSlot["reason"] | "fallback";
  readonly withSlots: <T, A, E, R>(
    parentThreadId: ThreadId,
    items: ReadonlyArray<T>,
    use: (claims: ReadonlyArray<WorkerClaim<T>>) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | AgentServiceError, R>;
  readonly withSlot: <A, E, R>(
    parentThreadId: ThreadId,
    use: (slot: WorkerSlot) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | AgentServiceError, R>;
  readonly requireFree: (parentThreadId: ThreadId) => Effect.Effect<void, AgentServiceError>;
}

/** Whether one run may start another worker, given how many places it already holds. */
export interface RunWorkers {
  readonly rootOf: (threadId: string) => string;
  readonly isFull: (rootId: string, reserved: number) => boolean;
}

const UNLIMITED: RunWorkers = { rootOf: (threadId) => threadId, isFull: () => false };

export const makeWorkerSlots = (
  db: Database,
  limit: () => number | null,
  workerBlock: () => "memory" | "cpu" | null,
  now = () => Date.now(),
  runs = UNLIMITED,
): WorkerSlots => {
  let reserved = 0;
  const reservedByRun = new Map<string, number>();
  let idleSince: number | null = null;
  const occupied = () => countActiveDelegations(db) - countHeldWorkers(db) + reserved;
  const isRunFull = (parentThreadId: string) => {
    const root = runs.rootOf(parentThreadId);
    return runs.isFull(root, reservedByRun.get(root) ?? 0);
  };
  // Workers held back by their own run's cap don't hold up other runs.
  const isAnotherWaiting = () =>
    db
      .query<{ readonly parent_thread_id: string }, []>(
        "SELECT DISTINCT parent_thread_id FROM agent_delegations WHERE environment_id IS NULL AND status='queued'",
      )
      .all()
      .some((row) => !isRunFull(row.parent_thread_id));
  const available = (parentThreadId: ThreadId, fromQueue: boolean) => {
    if (isRunFull(parentThreadId)) return "cap";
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
    if (!fromQueue && isAnotherWaiting()) return "cap";
    return null;
  };
  const reserve = (root: string, change: 1 | -1) => {
    reserved += change;
    reservedByRun.set(root, (reservedByRun.get(root) ?? 0) + change);
  };
  const takeSlot = (parentThreadId: ThreadId): WorkerSlot => {
    const block = available(parentThreadId, false);
    const root = runs.rootOf(parentThreadId);
    let held = block === null;
    if (held) reserve(root, 1);
    return {
      reason: block === "fallback" ? null : block,
      release: () => {
        if (held) reserve(root, -1);
        held = false;
      },
    };
  };

  return {
    resetWait: () => {
      idleSince = null;
    },
    admission: (parentThreadId) => available(parentThreadId, true),
    withSlot: (parentThreadId, use) =>
      Effect.acquireUseRelease(
        Effect.sync(() => takeSlot(parentThreadId)),
        use,
        (slot) => Effect.sync(slot.release),
      ),
    withSlots: (parentThreadId, items, use) =>
      Effect.acquireUseRelease(
        Effect.sync(() => items.map((item) => ({ item, slot: takeSlot(parentThreadId) }))),
        use,
        (claims) =>
          Effect.sync(() => {
            for (const { slot } of claims) slot.release();
          }),
      ),
    requireFree: (parentThreadId) =>
      Effect.suspend(() => {
        const block = available(parentThreadId, false);
        if (!block) return Effect.void;
        return Effect.fail(
          new AgentServiceError({
            reason: "rejected",
            detail:
              block === "cap" && isRunFull(parentThreadId)
                ? "This run already has as many workers as it may run at once. Send this when one settles."
                : block === "cap"
                  ? `Scuttle already runs ${occupied()} of at most ${limit()} workers or has workers queued.`
                  : `Host ${block === "cpu" ? "CPU" : block} pressure is critical.`,
          }),
        );
      }),
  };
};
