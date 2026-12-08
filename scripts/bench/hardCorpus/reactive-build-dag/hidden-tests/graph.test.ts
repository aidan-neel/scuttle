import { describe, expect, test } from "bun:test";
import { BuildError, BuildGraph, cacheKey, fingerprint } from "../src/index.ts";

const graphOf = (edges: Record<string, ReadonlyArray<string>>) => {
  const graph = new BuildGraph();
  for (const [id, deps] of Object.entries(edges)) graph.addTask({ id, deps, run: () => id });
  return graph;
};

const errorOf = (fn: () => unknown): BuildError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof BuildError) return error;
    throw error;
  }
  throw new Error("expected a BuildError");
};

const assertClosedCycle = (graph: BuildGraph, cycle: ReadonlyArray<string>) => {
  expect(cycle.length).toBeGreaterThanOrEqual(2);
  expect(cycle[0]).toBe(cycle.at(-1)!);
  for (let i = 0; i + 1 < cycle.length; i++) {
    expect(graph.dependencies(cycle[i]!)).toContain(cycle[i + 1]!);
  }
};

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

describe("structure", () => {
  test("rejects duplicate ids and unknown ids", () => {
    const graph = graphOf({ a: [] });
    expect(errorOf(() => graph.addTask({ id: "a", run: () => 1 })).code).toBe("DUPLICATE_TASK");
    expect(errorOf(() => graph.dependents("zzz")).code).toBe("UNKNOWN_TASK");
    expect(errorOf(() => graph.setInput("zzz", 1)).code).toBe("UNKNOWN_TASK");
  });

  test("tasks may be added before their dependencies", () => {
    const graph = graphOf({ app: ["lib"], lib: ["core"], core: [] });
    expect(graph.dependents("core")).toEqual(["lib"]);
    const order = graph.topoOrder();
    expect(order.indexOf("core")).toBeLessThan(order.indexOf("lib"));
    expect(order.indexOf("lib")).toBeLessThan(order.indexOf("app"));
  });

  test("a missing dependency names both ends", () => {
    const graph = graphOf({ app: ["lib"], lib: ["ghost"] });
    const error = errorOf(() => graph.topoOrder());
    expect(error.code).toBe("MISSING_DEPENDENCY");
    expect(error.message).toContain("lib");
    expect(error.message).toContain("ghost");
  });

  test("dependents() lists direct dependents sorted by id", () => {
    const graph = graphOf({ z: ["base"], a: ["base"], m: ["base", "a"], base: [] });
    expect(graph.dependents("base")).toEqual(["a", "m", "z"]);
    expect(graph.dependents("a")).toEqual(["m"]);
  });

  test("affectedBy returns the seeds and every transitive dependent", () => {
    const graph = graphOf({ a: [], b: ["a"], c: ["a"], d: ["b", "c"], e: [], f: ["e", "d"] });
    expect(graph.affectedBy(["b"])).toEqual(["b", "d", "f"]);
    expect(graph.affectedBy(["a", "e"])).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  test("topoOrder for a target only includes that target's closure", () => {
    const graph = graphOf({ a: [], b: ["a"], c: [], d: ["c"] });
    expect([...graph.topoOrder(["b"])].sort()).toEqual(["a", "b"]);
  });
});

describe("cycles", () => {
  test("reports the exact cycle path rotated to its smallest id", () => {
    const graph = graphOf({ entry: ["m"], m: ["k"], k: ["x"], x: ["m"] });
    expect(graph.findCycle()).toEqual(["k", "x", "m", "k"]);
    const error = errorOf(() => graph.topoOrder());
    expect(error.code).toBe("CYCLE");
    expect(error.cycle).toEqual(["k", "x", "m", "k"]);
  });

  test("a self-dependency is a cycle of one", () => {
    const graph = graphOf({ a: ["a"] });
    expect(graph.findCycle()).toEqual(["a", "a"]);
  });

  test("an acyclic graph with many diamonds has no cycle", () => {
    expect(layered(10, 30).findCycle()).toBeNull();
  });

  test("any reported cycle among several is a real closed path", () => {
    const graph = graphOf({
      a: ["b"],
      b: ["c", "d"],
      c: ["a"],
      d: ["e"],
      e: ["d"],
    });
    assertClosedCycle(graph, graph.findCycle()!);
  });

  test("a cycle outside the target's closure does not block it", () => {
    const graph = graphOf({ ok: ["base"], base: [], p: ["q"], q: ["p"] });
    expect(graph.findCycle(["ok"])).toBeNull();
    expect([...graph.topoOrder(["ok"])].sort()).toEqual(["base", "ok"]);
    expect(graph.findCycle()).toEqual(["p", "q", "p"]);
  });
});

describe("cache keys", () => {
  test("fingerprints ignore object key order", () => {
    expect(fingerprint({ a: 1, b: { c: [1, 2], d: null } })).toBe(
      fingerprint({ b: { d: null, c: [1, 2] }, a: 1 }),
    );
    expect(fingerprint([1, 2])).not.toBe(fingerprint([2, 1]));
  });

  test("cache keys ignore dependency declaration order", () => {
    const one = cacheKey("t", { flags: ["-O2"] }, [
      ["b", { out: 2 }],
      ["a", { out: 1 }],
    ]);
    const two = cacheKey("t", { flags: ["-O2"] }, [
      ["a", { out: 1 }],
      ["b", { out: 2 }],
    ]);
    expect(one).toBe(two);
  });

  test("cache keys change with the id, the input and any dependency output", () => {
    const base = cacheKey("t", 1, [["a", "x"]]);
    expect(cacheKey("u", 1, [["a", "x"]])).not.toBe(base);
    expect(cacheKey("t", 2, [["a", "x"]])).not.toBe(base);
    expect(cacheKey("t", 1, [["a", "y"]])).not.toBe(base);
    expect(cacheKey("t", 1, [["b", "x"]])).not.toBe(base);
  });
});
