import { describe, expect, test } from "bun:test";
import { queryTier, rankByQuery } from "@/lib/queryRank.ts";

const LABELS = ["Plan mode", "Model", "Reasoning", "New thread", "Compact"];
const rank = (query: string, labels: ReadonlyArray<string> = LABELS) =>
  rankByQuery(labels, query, (label) => queryTier([label], query)).items;

describe("queryTier", () => {
  test("ranks exact, prefix, word-boundary, and substring matches in that order", () => {
    expect(queryTier(["Model"], "model")).toBe(0);
    expect(queryTier(["Model"], "mo")).toBe(1);
    expect(queryTier(["Plan mode"], "mo")).toBe(2);
    expect(queryTier(["Compact"], "pa")).toBe(3);
    expect(queryTier(["Compact"], "zz")).toBeNull();
  });

  test("treats punctuation as a word boundary", () => {
    expect(queryTier(["scuttle:full-send"], "send")).toBe(2);
    expect(queryTier(["scuttle:go"], "go")).toBe(2);
  });

  test("does not treat an astral letter or a combining mark as a word boundary", () => {
    expect(queryTier(["\u{1d49c}mo"], "mo")).toBe(3);
    expect(queryTier(["re\u0301mo"], "mo")).toBe(3);
  });

  test("finds a word-boundary match after an earlier mid-word occurrence", () => {
    expect(queryTier(["demo mode"], "mo")).toBe(2);
  });

  test("returns the best tier across fields and ignores case", () => {
    expect(queryTier(["Plan mode", "plan"], "PLAN")).toBe(0);
    expect(queryTier(["Compact", "scuttle:compact"], "com")).toBe(1);
  });
});

describe("rankByQuery", () => {
  test("puts a prefix match above an earlier-declared word-boundary match", () => {
    expect(rank("mo")).toEqual(["Model", "Plan mode"]);
  });

  test("puts the prefix match first for /pl and /re", () => {
    expect(rank("pl")[0]).toBe("Plan mode");
    expect(rank("re")[0]).toBe("Reasoning");
  });

  test("puts an exact match above a prefix match declared before it", () => {
    expect(rank("new", ["New thread", "New"])).toEqual(["New", "New thread"]);
  });

  test("puts a word-boundary match above an earlier substring match", () => {
    expect(rank("th", ["Within", "New thread"])).toEqual(["New thread", "Within"]);
  });

  test("keeps declaration order within a tier", () => {
    expect(rank("o", ["Coal", "Bolt", "Goat"])).toEqual(["Coal", "Bolt", "Goat"]);
  });

  test("drops items that do not match", () => {
    expect(rank("zz")).toEqual([]);
  });

  test("returns every item in declaration order for an empty query", () => {
    expect(rank("")).toEqual(LABELS);
  });

  test("reports the best tier among the matches", () => {
    const bestTier = (query: string) =>
      rankByQuery(LABELS, query, (label) => queryTier([label], query)).bestTier;

    expect(bestTier("mo")).toBe(1);
    expect(bestTier("ad")).toBe(3);
    expect(bestTier("zz")).toBeNull();
  });
});
