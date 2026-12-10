import { describe, expect, it } from "bun:test";
import { SCENARIOS } from "../e2e/scenarios.ts";
import { parseShard, selectShard } from "../e2e/shard.ts";

describe("parseShard", () => {
  it("parses a 1-based index over a total", () => {
    expect(parseShard("1/6")).toEqual({ index: 1, total: 6 });
    expect(parseShard("6/6")).toEqual({ index: 6, total: 6 });
    expect(parseShard(" 2/4 ")).toEqual({ index: 2, total: 4 });
    expect(parseShard("1/1")).toEqual({ index: 1, total: 1 });
  });

  it.each(["", "3", "1/", "/6", "a/b", "1.5/6", "-1/6", "1/6/2", "1 / 6"])(
    "rejects malformed input %p",
    (raw) => {
      expect(() => parseShard(raw)).toThrow("expected <index>/<total>");
    },
  );

  it.each(["0/6", "7/6", "1/0", "0/0"])("rejects out-of-range input %p", (raw) => {
    expect(() => parseShard(raw)).toThrow("index must be between 1 and total");
  });
});

describe("selectShard", () => {
  it("distributes items round-robin by position", () => {
    const items = ["a", "b", "c", "d", "e", "f", "g"];

    expect(selectShard(items, { index: 1, total: 3 })).toEqual(["a", "d", "g"]);
    expect(selectShard(items, { index: 2, total: 3 })).toEqual(["b", "e"]);
    expect(selectShard(items, { index: 3, total: 3 })).toEqual(["c", "f"]);
  });

  it("returns every item for a single shard", () => {
    expect(selectShard([1, 2, 3], { index: 1, total: 1 })).toEqual([1, 2, 3]);
  });

  it("returns an empty shard when there are more shards than items", () => {
    expect(selectShard([1, 2], { index: 3, total: 4 })).toEqual([]);
  });

  it("keeps shard sizes within one of each other", () => {
    const items = Array.from({ length: 23 }, (_, i) => i);
    const sizes = [1, 2, 3, 4, 5].map((index) => selectShard(items, { index, total: 5 }).length);

    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });
});

describe("SCENARIOS across 6 shards", () => {
  const total = 6;
  const scenarioIds = [...new Set(SCENARIOS.map((scenario) => scenario.id))];
  const shards = Array.from({ length: total }, (_, i) =>
    selectShard(scenarioIds, { index: i + 1, total }),
  );

  it("covers every scenario id exactly once", () => {
    const union = shards.flat();

    expect(union.length).toBe(scenarioIds.length);
    expect(new Set(union).size).toBe(union.length);
    expect(union.toSorted((a, b) => a - b)).toEqual(scenarioIds.toSorted((a, b) => a - b));
  });

  it("runs every scenario in exactly one shard", () => {
    const runs = SCENARIOS.map(
      (scenario) => shards.filter((ids) => ids.includes(scenario.id)).length,
    );

    expect(runs.every((count) => count === 1)).toBe(true);
  });

  it("leaves no shard empty and keeps sizes balanced", () => {
    const sizes = shards.map((ids) => ids.length);

    expect(Math.min(...sizes)).toBeGreaterThan(0);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });
});
