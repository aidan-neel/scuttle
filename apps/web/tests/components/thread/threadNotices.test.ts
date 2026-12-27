import { describe, expect, it } from "bun:test";
import type { ThreadStatus, TurnStatus } from "@scuttle/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadNotices } from "../../../src/components/thread/ThreadNotices.tsx";
import { threadNotices } from "../../../src/components/thread/threadNotices.ts";

const DISABLED = 'Provider "Claude" is disabled. Enable it in Settings.';
const ERROR: ThreadStatus = { kind: "error", message: DISABLED };

const notices = (
  status: ThreadStatus,
  lastTurn: TurnStatus | null,
  submitError: string | null = null,
) =>
  threadNotices({
    submitError,
    thread: { status },
    turns: lastTurn === null ? [] : [{ status: lastTurn }],
  });

describe("threadNotices", () => {
  it("shows the thread's error when no failed turn already shows it", () => {
    expect(notices(ERROR, "completed")).toEqual([DISABLED]);
    expect(notices(ERROR, "interrupted")).toEqual([DISABLED]);
    expect(notices(ERROR, null)).toEqual([DISABLED]);
  });

  it("leaves the error to the turn when the last turn failed", () => {
    expect(notices(ERROR, "failed")).toEqual([]);
  });

  it("waits for a last turn that is still settling, so its failure shows only in the turn", () => {
    expect(notices(ERROR, "running")).toEqual([]);
  });

  it("shows the error when the failed last turn is hidden from the transcript", () => {
    const turns = [{ status: "failed" }, { status: "failed", origin: "bounce" }] as const;
    expect(threadNotices({ submitError: null, thread: { status: ERROR }, turns })).toEqual([
      DISABLED,
    ]);
  });

  it("clears when the thread leaves the error state", () => {
    expect(notices({ kind: "idle" }, "completed")).toEqual([]);
  });

  it("keeps a send error beside the thread's error, and shows a repeated text once", () => {
    expect(notices(ERROR, "completed", "Failed to send message.")).toEqual([
      DISABLED,
      "Failed to send message.",
    ]);
    expect(notices(ERROR, "completed", DISABLED)).toEqual([DISABLED]);
    expect(notices({ kind: "idle" }, "completed", "Failed to send message.")).toEqual([
      "Failed to send message.",
    ]);
  });

  it("leaves the error to the failed move that shows it with a way to retry", () => {
    const failed = {
      to: null,
      queuedAt: "2026-12-07T00:00:00Z",
      failure: DISABLED,
    };
    const thread = { status: ERROR, pendingEnvironmentMove: failed };
    expect(threadNotices({ submitError: null, thread, turns: [] })).toEqual([]);
  });

  it("shows nothing for a blank error message", () => {
    expect(notices({ kind: "error", message: "  " }, "completed")).toEqual([]);
  });
});

describe("ThreadNotices", () => {
  it("renders the message as plain text in a box that scrolls instead of growing", () => {
    const html = renderToStaticMarkup(
      createElement(ThreadNotices, { notices: ["**<b>Could not switch</b>**"] }),
    );
    expect(html).toContain("**&lt;b&gt;Could not switch&lt;/b&gt;**");
    expect(html).toContain("max-h-");
    expect(html).toContain("overflow-y-auto");
  });
});
