import { describe, expect, test } from "bun:test";
import { BuildError, BuildGraph, build, MemoryCache, type TaskContext } from "../src/index.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const errorOf = async (promise: Promise<unknown>): Promise<BuildError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BuildError) return error;
    throw error;
  }
  throw new Error("expected a BuildError");
};

const recorder = () => {
  const runs: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const task =
    (output: (ctx: TaskContext) => unknown, ms = 5) =>
    async (ctx: TaskContext) => {
      runs.push(ctx.id);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await sleep(ms);
        return output(ctx);
      } finally {
        inFlight -= 1;
      }
    };
  return { runs, task, max: () => maxInFlight };
};

describe("execution", () => {
  test("a diamond's shared dependency runs exactly once", async () => {
    const rec = recorder();
    const graph = new BuildGraph();
    graph.addTask({ id: "base", run: rec.task(() => 1, 20) });
    graph.addTask({
      id: "left",
      deps: ["base"],
      run: rec.task((c) => (c.deps.base as number) + 1),
    });
    graph.addTask({
      id: "right",
      deps: ["base"],
      run: rec.task((c) => (c.deps.base as number) * 10),
    });
    graph.addTask({
      id: "top",
      deps: ["left", "right"],
      run: rec.task((c) => [c.deps.left, c.deps.right]),
    });
    const report = await build(graph, { concurrency: 4 });
    expect(rec.runs.filter((id) => id === "base")).toHaveLength(1);
    expect(rec.runs).toHaveLength(4);
    expect(report.outputs.get("top")).toEqual([2, 10]);
  });

  test("never exceeds the concurrency limit and actually uses it", async () => {
    const rec = recorder();
    const graph = new BuildGraph();
    for (let i = 0; i < 24; i++) graph.addTask({ id: `t${i}`, run: rec.task(() => i, 8) });
    graph.addTask({
      id: "join",
      deps: Array.from({ length: 24 }, (_, i) => `t${i}`),
      run: rec.task(() => "done"),
    });
    await build(graph, { concurrency: 3 });
    expect(rec.max()).toBe(3);
    expect(rec.runs).toHaveLength(25);
  });

  test("a task starts only after every dependency finished", async () => {
    const finished = new Set<string>();
    const violations: string[] = [];
    const graph = new BuildGraph();
    const run = (ms: number) => async (ctx: TaskContext) => {
      for (const dep of graph.dependencies(ctx.id)) if (!finished.has(dep)) violations.push(ctx.id);
      await sleep(ms);
      finished.add(ctx.id);
      return ctx.id;
    };
    graph.addTask({ id: "slow", run: run(30) });
    graph.addTask({ id: "fast", run: run(1) });
    graph.addTask({ id: "mid", deps: ["fast"], run: run(1) });
    graph.addTask({ id: "end", deps: ["slow", "mid"], run: run(1) });
    await build(graph, { concurrency: 8 });
    expect(violations).toEqual([]);
  });

  test("only the targets' closure is built", async () => {
    const rec = recorder();
    const graph = new BuildGraph();
    graph.addTask({ id: "a", run: rec.task(() => 1) });
    graph.addTask({ id: "b", deps: ["a"], run: rec.task(() => 2) });
    graph.addTask({ id: "other", run: rec.task(() => 3) });
    const report = await build(graph, { targets: ["b"] });
    expect(rec.runs.toSorted()).toEqual(["a", "b"]);
    expect(report.outputs.has("other")).toBe(false);
  });

  test("a cycle rejects before any task runs", async () => {
    const rec = recorder();
    const graph = new BuildGraph();
    graph.addTask({ id: "ok", run: rec.task(() => 1) });
    graph.addTask({ id: "p", deps: ["q", "ok"], run: rec.task(() => 1) });
    graph.addTask({ id: "q", deps: ["p"], run: rec.task(() => 1) });
    const error = await errorOf(build(graph));
    expect(error.code).toBe("CYCLE");
    expect(error.cycle).toEqual(["p", "q", "p"]);
    await sleep(20);
    expect(rec.runs).toEqual([]);
  });
});

describe("failures", () => {
  test("a failure skips its dependents but independent branches still finish", async () => {
    const rec = recorder();
    const graph = new BuildGraph();
    graph.addTask({
      id: "broken",
      run: async () => {
        await sleep(1);
        throw new Error("compiler exploded");
      },
    });
    graph.addTask({ id: "child", deps: ["broken"], run: rec.task(() => 1) });
    graph.addTask({ id: "grandchild", deps: ["child"], run: rec.task(() => 1) });
    graph.addTask({ id: "slow-sibling", run: rec.task(() => "ok", 40) });
    const report = await build(graph, { concurrency: 2 });
    expect(report.failed).toEqual([{ id: "broken", error: "compiler exploded" }]);
    expect(report.skipped).toEqual(["child", "grandchild"]);
    expect(rec.runs).toEqual(["slow-sibling"]);
    expect(report.outputs.get("slow-sibling")).toBe("ok");
  });

  test("a synchronous throw is a task failure, not a crashed build", async () => {
    const graph = new BuildGraph();
    graph.addTask({
      id: "sync",
      run: () => {
        throw new Error("sync boom");
      },
    });
    const report = await build(graph);
    expect(report.failed).toEqual([{ id: "sync", error: "sync boom" }]);
  });
});

describe("cancellation", () => {
  test("abort stops new work and waits for running tasks before rejecting", async () => {
    const started: string[] = [];
    const settled: string[] = [];
    const graph = new BuildGraph();
    for (let i = 0; i < 10; i++) {
      graph.addTask({
        id: `t${i}`,
        run: async (ctx) => {
          started.push(ctx.id);
          await sleep(i === 0 ? 60 : 30);
          settled.push(ctx.id);
          return i;
        },
      });
    }
    const controller = new AbortController();
    const pending = build(graph, { concurrency: 2, signal: controller.signal });
    await sleep(10);
    controller.abort();
    const error = await errorOf(pending);
    expect(error.code).toBe("ABORTED");
    expect(started).toHaveLength(2);
    expect(settled.toSorted()).toEqual(started.toSorted());
  });

  test("running tasks observe the abort through ctx.signal", async () => {
    let sawAbort = false;
    const graph = new BuildGraph();
    graph.addTask({
      id: "listener",
      run: (ctx) =>
        new Promise((resolve) => {
          ctx.signal.addEventListener("abort", () => {
            sawAbort = true;
            resolve("stopped");
          });
        }),
    });
    const controller = new AbortController();
    const pending = build(graph, { signal: controller.signal });
    await sleep(5);
    controller.abort();
    expect((await errorOf(pending)).code).toBe("ABORTED");
    expect(sawAbort).toBe(true);
  });

  test("an already-aborted signal runs nothing", async () => {
    const rec = recorder();
    const graph = new BuildGraph();
    graph.addTask({ id: "a", run: rec.task(() => 1) });
    const controller = new AbortController();
    controller.abort();
    expect((await errorOf(build(graph, { signal: controller.signal }))).code).toBe("ABORTED");
    expect(rec.runs).toEqual([]);
  });
});

describe("incremental rebuilds", () => {
  const pipeline = (rec: ReturnType<typeof recorder>) => {
    const graph = new BuildGraph();
    graph.addTask({
      id: "parse",
      input: { file: "main.c", text: "int main(){}" },
      run: rec.task(() => ({ ast: "main" }), 1),
    });
    graph.addTask({
      id: "config",
      input: { opt: 2 },
      run: rec.task((c) => ({ opt: 2, id: c.id }), 1),
    });
    graph.addTask({ id: "compile", deps: ["parse", "config"], run: rec.task(() => "obj", 1) });
    graph.addTask({ id: "link", deps: ["compile"], run: rec.task(() => "bin", 1) });
    return graph;
  };

  test("an unchanged rebuild is served entirely from cache", async () => {
    const rec = recorder();
    const cache = new MemoryCache();
    const graph = pipeline(rec);
    await build(graph, { cache });
    const second = await build(graph, { cache });
    expect(rec.runs).toHaveLength(4);
    expect(second.cached.toSorted()).toEqual(["compile", "config", "link", "parse"]);
    expect(second.executed).toEqual([]);
    expect(second.outputs.get("link")).toBe("bin");
  });

  test("changing an input reruns that task and its dependents", async () => {
    const rec = recorder();
    const cache = new MemoryCache();
    const graph = new BuildGraph();
    graph.addTask({ id: "src", input: 1, run: rec.task((c) => `v${c.input}`, 1) });
    graph.addTask({ id: "lib", deps: ["src"], run: rec.task((c) => `lib(${c.deps.src})`, 1) });
    graph.addTask({ id: "docs", input: "d", run: rec.task(() => "docs", 1) });
    await build(graph, { cache });
    graph.setInput("src", 2);
    const report = await build(graph, { cache });
    expect(report.executed.toSorted()).toEqual(["lib", "src"]);
    expect(report.cached).toEqual(["docs"]);
    expect(report.outputs.get("lib")).toBe("lib(v2)");
  });

  test("early cutoff: same output after an input change keeps dependents cached", async () => {
    const rec = recorder();
    const cache = new MemoryCache();
    const graph = pipeline(rec);
    await build(graph, { cache });
    graph.setInput("parse", { text: "int main(){}", file: "main.c", comment: "whitespace only" });
    const report = await build(graph, { cache });
    expect(report.executed).toEqual(["parse"]);
    expect(report.cached.toSorted()).toEqual(["compile", "config", "link"]);
  });

  test("reordering keys inside an input object is not a change", async () => {
    const rec = recorder();
    const cache = new MemoryCache();
    const graph = pipeline(rec);
    await build(graph, { cache });
    graph.setInput("parse", { text: "int main(){}", file: "main.c" });
    const report = await build(graph, { cache });
    expect(report.executed).toEqual([]);
  });
});
