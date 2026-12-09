import { describe, expect, test } from "bun:test";
import {
  advanceSeenMarks,
  createBatchedWriter,
  isThreadUnread,
  parseSeenMarks,
} from "../../src/lib/threadSeen.ts";
import { makeThread } from "../support/workspaceFixtures.ts";

const EARLIER = "2026-12-01T00:00:00.000Z";
const LATER = "2026-12-01T00:05:00.000Z";

describe("isThreadUnread", () => {
  test("is unread when the thread changed after it was last seen", () => {
    const thread = makeThread("a", { updatedAt: LATER });

    expect(isThreadUnread(thread, { a: EARLIER }, null)).toBe(true);
  });

  test("is read when nothing changed since it was last seen", () => {
    const thread = makeThread("a", { updatedAt: LATER });

    expect(isThreadUnread(thread, { a: LATER }, null)).toBe(false);
  });

  test("is read while the thread is open", () => {
    const thread = makeThread("a", { updatedAt: LATER });

    expect(isThreadUnread(thread, { a: EARLIER }, "a")).toBe(false);
  });

  test("is read while a turn is still running", () => {
    const thread = makeThread("a", {
      updatedAt: LATER,
      status: { kind: "running", startedAt: LATER, phase: "working" },
    });

    expect(isThreadUnread(thread, { a: EARLIER }, null)).toBe(false);
  });

  test("is read when the thread has never been observed", () => {
    const thread = makeThread("a", { updatedAt: LATER });

    expect(isThreadUnread(thread, {}, null)).toBe(false);
  });
});

describe("advanceSeenMarks", () => {
  test("marks a thread seen at its current update time when first observed", () => {
    const next = advanceSeenMarks({}, [makeThread("a", { updatedAt: LATER })], null);

    expect(next).toEqual({ a: LATER });
  });

  test("keeps the old mark for a thread that changed while closed", () => {
    const next = advanceSeenMarks({ a: EARLIER }, [makeThread("a", { updatedAt: LATER })], null);

    expect(next).toEqual({ a: EARLIER });
  });

  test("moves the mark forward for the open thread", () => {
    const next = advanceSeenMarks({ a: EARLIER }, [makeThread("a", { updatedAt: LATER })], "a");

    expect(next).toEqual({ a: LATER });
  });

  test("drops marks for threads that no longer exist", () => {
    const next = advanceSeenMarks({ a: EARLIER, gone: EARLIER }, [makeThread("a")], null);

    expect(Object.keys(next)).toEqual(["a"]);
  });

  test("keeps every mark when the thread list is empty", () => {
    const seen = { a: EARLIER };

    expect(advanceSeenMarks(seen, [], null)).toBe(seen);
  });

  test("returns the same object when nothing changed", () => {
    const seen = { a: EARLIER };

    expect(advanceSeenMarks(seen, [makeThread("a", { updatedAt: LATER })], null)).toBe(seen);
  });
});

describe("parseSeenMarks", () => {
  test("reads stored marks", () => {
    expect(parseSeenMarks(JSON.stringify({ a: EARLIER }))).toEqual({ a: EARLIER });
  });

  test("falls back to no marks when nothing is stored", () => {
    expect(parseSeenMarks(null)).toEqual({});
  });

  test("falls back to no marks when the stored value is not valid JSON", () => {
    expect(parseSeenMarks("{not json")).toEqual({});
  });

  test("falls back to no marks when the stored value has the wrong shape", () => {
    expect(parseSeenMarks(JSON.stringify({ a: 42 }))).toEqual({});
    expect(parseSeenMarks(JSON.stringify(["a"]))).toEqual({});
  });
});

describe("createBatchedWriter", () => {
  test("writes only the newest value once after a burst of changes", async () => {
    const written: Array<number> = [];
    const writer = createBatchedWriter((value: number) => written.push(value), 5);
    for (let value = 1; value <= 20; value += 1) writer.queue(value);
    expect(written).toEqual([]);

    await Bun.sleep(20);

    expect(written).toEqual([20]);
  });

  test("writes a waiting value at once when flushed, as when the page hides", () => {
    const written: Array<string> = [];
    const writer = createBatchedWriter((value: string) => written.push(value), 60_000);
    writer.queue("marks");
    writer.flush();
    writer.flush();

    expect(written).toEqual(["marks"]);
  });
});
