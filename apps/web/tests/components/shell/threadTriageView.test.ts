import { describe, expect, test } from "bun:test";
import {
  arrangeTriageView,
  triageViewOf,
  viewAfter,
} from "../../../src/components/shell/threadTriageView.ts";
import { makeThread } from "../../support/workspaceFixtures.ts";

const PINNED_AT = "2026-12-07T10:00:00.000Z";
const LATER = "2026-12-08T09:00:00.000Z";

describe("arrangeTriageView", () => {
  test("floats pinned threads to the top and keeps the given order within each group", () => {
    const threads = [
      makeThread("a"),
      makeThread("b", { pinnedAt: PINNED_AT }),
      makeThread("c"),
      makeThread("d", { pinnedAt: PINNED_AT }),
    ];

    expect(arrangeTriageView(threads, "active").map((thread) => String(thread.id))).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
  });

  test("keeps snoozed and archived threads out of the active view", () => {
    const threads = [
      makeThread("active"),
      makeThread("snoozed", { snoozedUntil: LATER, pinnedAt: PINNED_AT }),
      makeThread("archived", { archivedAt: PINNED_AT }),
    ];

    expect(arrangeTriageView(threads, "active").map((thread) => String(thread.id))).toEqual([
      "active",
    ]);
    expect(arrangeTriageView(threads, "snoozed").map((thread) => String(thread.id))).toEqual([
      "snoozed",
    ]);
    expect(arrangeTriageView(threads, "archived").map((thread) => String(thread.id))).toEqual([
      "archived",
    ]);
  });
});

describe("viewAfter", () => {
  test("predicts which view a thread lands in after each triage action", () => {
    const thread = makeThread("a");
    const archived = makeThread("b", { archivedAt: PINNED_AT });
    const snoozed = makeThread("c", { snoozedUntil: LATER });

    expect(viewAfter(thread, { action: "archive" })).toBe("archived");
    expect(viewAfter(thread, { action: "snooze", snoozedUntil: LATER })).toBe("snoozed");
    expect(viewAfter(archived, { action: "snooze", snoozedUntil: LATER })).toBe("archived");
    expect(viewAfter(archived, { action: "pin" })).toBe("active");
    expect(viewAfter(snoozed, { action: "unsnooze" })).toBe("active");
    expect(viewAfter(thread, { action: "mark_unread" })).toBe(triageViewOf(thread));
  });
});
