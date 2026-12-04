import { describe, expect, test } from "bun:test";
import type { ThreadStatus } from "@scuttle/contracts";
import { ApprovalId } from "@scuttle/shared/ids";
import { threadRowCue, threadTitleTone } from "../../src/lib/threadRowCue.ts";

const IDLE: ThreadStatus = { kind: "idle" };
const RUNNING: ThreadStatus = {
  kind: "running",
  startedAt: "2026-12-01T00:00:00.000Z",
  phase: "working",
};
const NEEDS_INPUT: ThreadStatus = { kind: "needs-input", approvalId: ApprovalId.make("ap-1") };
const ERROR: ThreadStatus = { kind: "error", message: "Provider failed" };

describe("threadRowCue", () => {
  test("shows the status of a thread that is running, waiting on input, or failed", () => {
    expect(threadRowCue(RUNNING, false)).toBe("running");
    expect(threadRowCue(NEEDS_INPUT, false)).toBe("needs-input");
    expect(threadRowCue(ERROR, false)).toBe("error");
  });

  test("keeps the status cue when the thread is also unread", () => {
    expect(threadRowCue(NEEDS_INPUT, true)).toBe("needs-input");
    expect(threadRowCue(ERROR, true)).toBe("error");
  });

  test("shows an idle thread with unseen work as finished", () => {
    expect(threadRowCue(IDLE, true)).toBe("finished");
  });

  test("shows no cue for an idle thread that has been read", () => {
    expect(threadRowCue(IDLE, false)).toBeNull();
  });
});

describe("threadTitleTone", () => {
  const quiet = { unread: false, selected: false };

  test("is unread whenever the thread is unread", () => {
    expect(threadTitleTone(IDLE, { unread: true, selected: false })).toBe("unread");
    expect(threadTitleTone(ERROR, { unread: true, selected: true })).toBe("unread");
  });

  test("is active for the selected thread and for threads that are working or waiting", () => {
    expect(threadTitleTone(IDLE, { unread: false, selected: true })).toBe("active");
    expect(threadTitleTone(RUNNING, quiet)).toBe("active");
    expect(threadTitleTone(NEEDS_INPUT, quiet)).toBe("active");
  });

  test("is quiet for read threads that are idle or failed", () => {
    expect(threadTitleTone(IDLE, quiet)).toBe("quiet");
    expect(threadTitleTone(ERROR, quiet)).toBe("quiet");
  });
});
