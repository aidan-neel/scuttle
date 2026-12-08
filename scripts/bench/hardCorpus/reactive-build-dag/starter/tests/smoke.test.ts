import { expect, test } from "bun:test";
import { BuildGraph, build, MemoryCache } from "../src/index.ts";

test("builds a small chain in dependency order", async () => {
  const graph = new BuildGraph();
  graph.addTask({ id: "core", run: () => 1 });
  graph.addTask({ id: "lib", deps: ["core"], run: (ctx) => (ctx.deps.core as number) + 1 });
  graph.addTask({ id: "app", deps: ["lib"], run: (ctx) => (ctx.deps.lib as number) * 10 });
  const report = await build(graph);
  expect(report.outputs.get("app")).toBe(20);
});

test("a second build with the same cache runs nothing", async () => {
  const graph = new BuildGraph();
  let runs = 0;
  graph.addTask({ id: "a", input: "x", run: () => ++runs });
  const cache = new MemoryCache();
  await build(graph, { cache });
  const second = await build(graph, { cache });
  expect(runs).toBe(1);
  expect(second.cached).toEqual(["a"]);
});
