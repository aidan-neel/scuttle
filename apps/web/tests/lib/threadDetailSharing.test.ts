import { describe, expect, test } from "bun:test";
import { mergeThreadDetailSnapshot } from "@/lib/threadDetailReducer.ts";
import { makeDetail, makeTurn } from "../support/workspaceFixtures.ts";

const copy = <T>(value: T): T => structuredClone(value);

describe("thread detail structural sharing", () => {
  test("an identical snapshot returns the cached detail itself, so nothing re-renders", () => {
    const existing = makeDetail("t1", [
      makeTurn("t1", "a", { status: "completed", assistantMessage: "done" }),
      makeTurn("t1", "b", { status: "completed", assistantMessage: "also done" }),
    ]);

    expect(mergeThreadDetailSnapshot(existing, copy(existing))).toBe(existing);
  });

  test("only the changed turn gets a new object; the rest keep theirs", () => {
    const existing = makeDetail("t1", [
      makeTurn("t1", "a", { status: "completed", assistantMessage: "done" }),
      makeTurn("t1", "b", { status: "completed", assistantMessage: "first draft" }),
    ]);
    const incoming = copy(existing);
    const turns = incoming.turns.map((turn, index) =>
      index === 1 ? { ...turn, assistantMessage: "final answer" } : turn,
    );
    const merged = mergeThreadDetailSnapshot(existing, { ...incoming, turns });

    expect(merged).not.toBe(existing);
    expect(merged.thread).toBe(existing.thread);
    expect(merged.turns[0]).toBe(existing.turns[0]);
    expect(merged.turns[1]?.assistantMessage).toBe("final answer");
  });

  test("a running turn keeps streamed text the snapshot has not caught up with", () => {
    const existing = makeDetail("t1", [makeTurn("t1", "a", { assistantMessage: "Hello wor" })]);
    const incoming = makeDetail("t1", [makeTurn("t1", "a", { assistantMessage: "Hello" })]);

    expect(mergeThreadDetailSnapshot(existing, incoming).turns[0]?.assistantMessage).toBe(
      "Hello wor",
    );
  });
});
