import { describe, expect, test } from "bun:test";
import { BuildGraph, build } from "../src/index.ts";

/** `layers` layers of `width` nodes; each node depends on three nodes of the layer below. */
const layered = (layers: number, width: number) => {
  const graph = new BuildGraph();
  for (let layer = 0; layer < layers; layer++) {
    for (let i = 0; i < width; i++) {
      const deps = layer === 0 ? [] : [0, 1, 2].map((k) => `n${layer - 1}_${(i + k * 7) % width}`);
      graph.addTask({ id: `n${layer}_${i}`, deps, input: i, run: () => i });
    }
  }
  return graph;
};

describe("scale", () => {
  test("cycle detection, ordering and invalidation on 4,000 nodes stay linear", () => {
    const graph = layered(40, 100);
    const started = performance.now();
    expect(graph.findCycle()).toBeNull();
    const order = graph.topoOrder();
    const affected = graph.affectedBy(["n0_0"]);
    const elapsed = performance.now() - started;
    expect(order).toHaveLength(4_000);
    const position = new Map(order.map((id, i) => [id, i]));
    for (const id of order) {
      for (const dep of graph.dependencies(id)) {
        expect(position.get(dep)!).toBeLessThan(position.get(id)!);
      }
    }
    expect(affected).toHaveLength(1_600);
    expect(elapsed).toBeLessThan(1_500);
  });

  test("a 20,000-task chain does not overflow the stack", () => {
    const graph = new BuildGraph();
    for (let i = 0; i < 20_000; i++)
      graph.addTask({ id: `c${i}`, deps: i === 0 ? [] : [`c${i - 1}`], run: () => i });
    expect(graph.findCycle()).toBeNull();
    expect(graph.topoOrder()[0]).toBe("c0");
  });

  test("a 4,000-task build finishes with every task run exactly once", async () => {
    const graph = new BuildGraph();
    const counts = new Map<string, number>();
    for (let layer = 0; layer < 40; layer++) {
      for (let i = 0; i < 100; i++) {
        const id = `n${layer}_${i}`;
        const deps = layer === 0 ? [] : [0, 1, 2].map((k) => `n${layer - 1}_${(i + k * 7) % 100}`);
        graph.addTask({
          id,
          deps,
          run: () => {
            counts.set(id, (counts.get(id) ?? 0) + 1);
            return i;
          },
        });
      }
    }
    const started = performance.now();
    const report = await build(graph, { concurrency: 16 });
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(report.outputs.size).toBe(4_000);
    expect([...counts.values()].every((n) => n === 1)).toBe(true);
    expect(counts.size).toBe(4_000);
  }, 20_000);
});
