import * as NodePath from "node:path";
import * as Effect from "effect/Effect";

interface CheckpointScope {
  readonly cwd: string;
  readonly threadId?: string;
}

const tails = new Map<string, Promise<unknown>>();

const keysOf = ({ cwd, threadId }: CheckpointScope) => [
  NodePath.resolve(cwd),
  ...(threadId === undefined ? [] : [`thread:${threadId}`]),
];

const settled = (keys: ReadonlyArray<string>) => Promise.allSettled(keys.map((k) => tails.get(k)));

/** Waits for the work already queued, so the checkout is not changed under a running capture. */
export const waitForCheckpointWork = (scope: CheckpointScope) => settled(keysOf(scope));

/**
 * Runs `work` after earlier work on the same checkout or thread. `work` must not wait on its own
 * scope (the waiting `CheckpointService` methods do), or it deadlocks.
 */
export const queueCheckpointWork = <A>(
  scope: CheckpointScope,
  work: () => Promise<A>,
): Promise<A> => {
  const keys = keysOf(scope);
  const job = settled(keys).then(work);
  for (const key of keys) tails.set(key, job);

  const clear = () => {
    for (const key of keys) if (tails.get(key) === job) tails.delete(key);
  };
  void job.then(clear, clear);

  return job;
};

export const checkpointWorkSettled = (scope: CheckpointScope): Effect.Effect<void> =>
  Effect.asVoid(Effect.promise(() => waitForCheckpointWork(scope)));

export const allCheckpointWorkSettled: Effect.Effect<void> = Effect.asVoid(
  Effect.promise(() => Promise.allSettled(tails.values())),
);
