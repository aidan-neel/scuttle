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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Builds the targets (default: every task), running dependencies first. */
export const build = async (
  graph: BuildGraph,
  options: BuildOptions = {},
): Promise<BuildReport> => {
  const concurrency = options.concurrency ?? 4;
  const order = graph.topoOrder(options.targets);
  const outputs = new Map<string, unknown>();
  const keys = new Map<string, string>();
  const executed: string[] = [];
  const cached: string[] = [];
  const controller = new AbortController();
  options.signal?.addEventListener("abort", () => controller.abort());
  let running = 0;

  const runTask = async (id: string): Promise<unknown> => {
    const node = graph.task(id);
    const values = await Promise.all(node.deps.map((dep) => runTask(dep)));
    const deps = Object.fromEntries(node.deps.map((dep, i) => [dep, values[i]]));
    const key = cacheKey(
      id,
      node.input,
      node.deps.map((dep) => [dep, keys.get(dep)] as const),
    );
    keys.set(id, key);
    const hit = options.cache?.get(key);
    if (hit) {
      cached.push(id);
      outputs.set(id, hit.value);
      return hit.value;
    }
    while (running >= concurrency) await sleep(1);
    running += 1;
    executed.push(id);
    try {
      const output = await node.run({ id, input: node.input, deps, signal: controller.signal });
      outputs.set(id, output);
      options.cache?.set(key, output);
      return output;
    } finally {
      running -= 1;
    }
  };

  const roots = order.filter(
    (id) => !order.some((other) => graph.dependencies(other).includes(id)),
  );
  await Promise.all(roots.map((id) => runTask(id)));
  if (controller.signal.aborted) throw new BuildError("ABORTED", "build was aborted");
  return { outputs, executed, cached, failed: [], skipped: [] };
};
