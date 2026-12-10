import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";

export interface ThreadTurnBoundary {
  /** Runs `task` once every earlier task on the thread has finished. */
  readonly run: <A>(threadId: ThreadId, task: () => Promise<A>) => Promise<A>;
  /** Runs `effect` the same way, keeping its typed failure. */
  readonly runEffect: <A, E>(
    threadId: ThreadId,
    effect: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E>;
  readonly isHeld: (threadId: ThreadId) => boolean;
  /** Drains the thread's queue now, or once its tasks have all finished. */
  readonly requestDrain: (threadId: ThreadId) => void;
}

interface Chain {
  tail: Promise<void>;
  pending: number;
}

/**
 * Serializes the work between two turns of a thread: applying a waiting machine move and starting
 * the next queued message. While a thread is held, new messages wait on its queue.
 */
export const makeThreadTurnBoundary = (onDrainRequested: (threadId: ThreadId) => void) => {
  const chains = new Map<ThreadId, Chain>();
  const drainRequests = new Set<ThreadId>();

  const release = (threadId: ThreadId, chain: Chain) => {
    chain.pending -= 1;
    if (chain.pending > 0) return;

    chains.delete(threadId);
    if (drainRequests.delete(threadId)) onDrainRequested(threadId);
  };

  const run = <A>(threadId: ThreadId, task: () => Promise<A>): Promise<A> => {
    const chain = chains.get(threadId) ?? { tail: Promise.resolve(), pending: 0 };
    chain.pending += 1;
    chains.set(threadId, chain);

    const result = chain.tail.then(task);
    chain.tail = result.then(
      () => release(threadId, chain),
      () => release(threadId, chain),
    );
    return result;
  };

  const runEffect = <A, E>(threadId: ThreadId, effect: Effect.Effect<A, E>) =>
    Effect.flatMap(
      Effect.promise(() => run(threadId, () => Effect.runPromiseExit(effect))),
      (exit) => exit,
    );

  return {
    run,
    runEffect,
    isHeld: (threadId) => chains.has(threadId),
    requestDrain: (threadId) => {
      if (chains.has(threadId)) drainRequests.add(threadId);
      else onDrainRequested(threadId);
    },
  } satisfies ThreadTurnBoundary;
};
