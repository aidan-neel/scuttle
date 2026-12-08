import type { BuildCache } from "./cache.ts";
import { BuildError } from "./errors.ts";
import type { BuildGraph } from "./graph.ts";
import { cacheKey } from "./hash.ts";

export interface BuildOptions {
  readonly targets?: ReadonlyArray<string>;
  readonly concurrency?: number;
  readonly signal?: AbortSignal;
  readonly cache?: BuildCache;
}

export interface BuildReport {
  readonly outputs: ReadonlyMap<string, unknown>;
  readonly executed: ReadonlyArray<string>;
  readonly cached: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<{ readonly id: string; readonly error: string }>;
  readonly skipped: ReadonlyArray<string>;
}

const aborted = () => new BuildError("ABORTED", "build was aborted");

/**
 * Runs the targets' closure. Each task runs at most once, after all of its dependencies succeed,
 * with at most `concurrency` runs in flight. A failure skips its dependents but not other branches.
 * On abort no new task starts, and the build rejects only after every started task has settled.
 */
export const build = (graph: BuildGraph, options: BuildOptions = {}): Promise<BuildReport> => {
  const concurrency = options.concurrency ?? 4;
  if (!Number.isInteger(concurrency) || concurrency < 1)
    return Promise.reject(new RangeError("concurrency must be a positive integer"));
  let order: ReadonlyArray<string>;
  try {
    order = graph.topoOrder(options.targets);
  } catch (error) {
    return Promise.reject(error);
  }
  if (options.signal?.aborted) return Promise.reject(aborted());

  const rank = new Map(order.map((id, index) => [id, index]));
  const waiting = new Map(order.map((id) => [id, graph.dependencies(id).length]));
  const ready = order.filter((id) => waiting.get(id) === 0);
  const outputs = new Map<string, unknown>();
  const executed: string[] = [];
  const cached: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
  const skipped = new Set<string>();
  const misses = new Map<string, { key: string; deps: Record<string, unknown> }>();
  const controller = new AbortController();
  let running = 0;

  return new Promise<BuildReport>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      controller.abort(options.signal?.reason);
      pump();
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const finish = () => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      if (controller.signal.aborted) {
        reject(aborted());
        return;
      }
      resolve({ outputs, executed, cached, failed, skipped: [...skipped].sort() });
    };

    const release = (id: string) => {
      for (const dependent of graph.dependents(id)) {
        if (!rank.has(dependent)) continue;
        const left = waiting.get(dependent)! - 1;
        waiting.set(dependent, left);
        if (left === 0) insertReady(dependent);
      }
    };

    const insertReady = (id: string) => {
      const at = ready.findIndex((other) => rank.get(other)! > rank.get(id)!);
      if (at < 0) ready.push(id);
      else ready.splice(at, 0, id);
    };

    const skipDependents = (id: string) => {
      for (const dependent of graph.affectedBy([id])) {
        if (dependent !== id && rank.has(dependent)) skipped.add(dependent);
      }
    };

    const start = (id: string, key: string, deps: Record<string, unknown>) => {
      running += 1;
      executed.push(id);
      const node = graph.task(id);
      Promise.resolve()
        .then(() => node.run({ id, input: node.input, deps, signal: controller.signal }))
        .then(
          (output) => {
            outputs.set(id, output);
            options.cache?.set(key, output);
            release(id);
          },
          (error: unknown) => {
            failed.push({ id, error: error instanceof Error ? error.message : String(error) });
            skipDependents(id);
          },
        )
        .finally(() => {
          running -= 1;
          pump();
        });
    };

    const pump = () => {
      while (!controller.signal.aborted && ready.length > 0) {
        const id = ready[0]!;
        let miss = misses.get(id);
        if (!miss) {
          const node = graph.task(id);
          const deps = Object.fromEntries(node.deps.map((dep) => [dep, outputs.get(dep)]));
          const key = cacheKey(id, node.input, Object.entries(deps));
          const hit = options.cache?.get(key);
          if (hit) {
            ready.shift();
            outputs.set(id, hit.value);
            cached.push(id);
            release(id);
            continue;
          }
          miss = { key, deps };
          misses.set(id, miss);
        }
        if (running >= concurrency) break;
        ready.shift();
        start(id, miss.key, miss.deps);
      }
      if (running === 0 && (controller.signal.aborted || ready.length === 0)) finish();
    };

    pump();
  });
};
