import { describe, expect, test } from "bun:test";
import { summaryOptions } from "../../../../src/components/thread/crew/railSummary.ts";

describe("summaryOptions", () => {
  test("drops done first, then working, so who needs you stays last", () => {
    expect(summaryOptions({ working: 2, needsYou: 1, done: 1 })).toEqual([
      "2 working · 1 needs you · 1 done",
      "2 working · 1 needs you",
      "1 needs you",
    ]);
  });

  test("with nobody waiting on you, the most compact summary keeps the working count", () => {
    expect(summaryOptions({ working: 3, needsYou: 0, done: 2 })).toEqual([
      "3 working · 2 done",
      "3 working",
    ]);
  });

  test("offers each distinct summary once", () => {
    expect(summaryOptions({ working: 0, needsYou: 2, done: 0 })).toEqual(["2 need you"]);
  });

  test("with no workers yet, says so", () => {
    expect(summaryOptions({ working: 0, needsYou: 0, done: 0 })).toEqual(["No workers yet"]);
  });

  test("a crew that has only finished keeps its done count", () => {
    expect(summaryOptions({ working: 0, needsYou: 0, done: 4 })).toEqual(["4 done"]);
  });

  test("labels a past round's workers as the last round", () => {
    expect(summaryOptions({ working: 0, needsYou: 0, done: 2 }, "last-round")).toEqual([
      "Last round · 2 done",
    ]);
  });
});
