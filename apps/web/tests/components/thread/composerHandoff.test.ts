import { afterEach, describe, expect, test } from "bun:test";
import {
  clearComposerHandoff,
  hasPendingComposerHandoff,
  isNewThreadArrival,
  offerComposerHandoff,
  takeComposerHandoff,
} from "../../../src/components/thread/composerHandoff.ts";

const SURFACE = { left: 424, top: 477, width: 720, height: 102 };
const OFFERED_AT = 10_000;

afterEach(() => {
  clearComposerHandoff();
});

describe("composer handoff", () => {
  test("gives the thread it was offered to where Home's composer sat", () => {
    offerComposerHandoff("thread-1", SURFACE, OFFERED_AT);

    expect(hasPendingComposerHandoff(OFFERED_AT + 40)).toBe(true);
    expect(isNewThreadArrival("thread-1")).toBe(true);
    expect(takeComposerHandoff("thread-1", OFFERED_AT + 40)).toEqual({
      threadId: "thread-1",
      surface: SURFACE,
      capturedAt: OFFERED_AT,
    });
    expect(hasPendingComposerHandoff(OFFERED_AT + 40)).toBe(false);
    expect(isNewThreadArrival("thread-1")).toBe(true);
  });

  test("is taken once, so coming back to the thread plays nothing", () => {
    offerComposerHandoff("thread-1", SURFACE, OFFERED_AT);
    takeComposerHandoff("thread-1", OFFERED_AT);

    expect(takeComposerHandoff("thread-1", OFFERED_AT)).toBeNull();
  });

  test("is dropped when another thread opens first", () => {
    offerComposerHandoff("thread-1", SURFACE, OFFERED_AT);

    expect(takeComposerHandoff("thread-2", OFFERED_AT)).toBeNull();
    expect(takeComposerHandoff("thread-1", OFFERED_AT)).toBeNull();
  });

  test("expires after a second and a half", () => {
    offerComposerHandoff("thread-1", SURFACE, OFFERED_AT);
    expect(hasPendingComposerHandoff(OFFERED_AT + 1500)).toBe(true);
    expect(takeComposerHandoff("thread-1", OFFERED_AT + 1500)).not.toBeNull();

    offerComposerHandoff("thread-1", SURFACE, OFFERED_AT);
    expect(hasPendingComposerHandoff(OFFERED_AT + 1501)).toBe(false);
    expect(takeComposerHandoff("thread-1", OFFERED_AT + 1501)).toBeNull();
  });

  test("replaces the arriving thread when a newer thread starts from Home", () => {
    offerComposerHandoff("thread-1", SURFACE, OFFERED_AT);
    offerComposerHandoff("thread-2", SURFACE, OFFERED_AT + 10);

    expect(isNewThreadArrival("thread-1")).toBe(false);
    expect(isNewThreadArrival("thread-2")).toBe(true);
  });
});
