import { describe, expect, it } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  formatElapsedTokens,
  isTurnWorking,
  resolveLiveStepSummary,
  WorkProgress,
} from "../../../src/components/thread/WorkProgress.tsx";

const makeTurn = (overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "hi",
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: "2026-11-27T00:00:00.000Z",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet-4-6",
  },
  activities: [],
  approvals: [],
  ...overrides,
});

const makeActivity = (status: ActivityItem["status"]): ActivityItem => ({
  id: ActivityId.make("act-1"),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "command",
  label: "Ran command",
  activeLabel: "Running command",
  status,
  startedAt: "2026-11-27T00:00:01.000Z",
});

describe("formatElapsedTokens", () => {
  it("assigns stable right-aligned keys to second digits", () => {
    expect(formatElapsedTokens(9_000)).toEqual([
      { key: "s-0", char: "9", isDigit: true },
      { key: "u-s", char: "s", isDigit: false },
    ]);
    expect(formatElapsedTokens(10_000)).toEqual([
      { key: "s-1", char: "1", isDigit: true },
      { key: "s-0", char: "0", isDigit: true },
      { key: "u-s", char: "s", isDigit: false },
    ]);
    expect(formatElapsedTokens(16_400)).toEqual([
      { key: "s-1", char: "1", isDigit: true },
      { key: "s-0", char: "6", isDigit: true },
      { key: "u-s", char: "s", isDigit: false },
    ]);
  });

  it("formats whole minutes and minute-second spans with stable unit keys", () => {
    expect(formatElapsedTokens(60_000)).toEqual([
      { key: "m-0", char: "1", isDigit: true },
      { key: "u-m", char: "m", isDigit: false },
    ]);
    expect(formatElapsedTokens(75_000)).toEqual([
      { key: "m-0", char: "1", isDigit: true },
      { key: "u-m", char: "m", isDigit: false },
      { key: "sp", char: " ", isDigit: false },
      { key: "s-1", char: "1", isDigit: true },
      { key: "s-0", char: "5", isDigit: true },
      { key: "u-s", char: "s", isDigit: false },
    ]);
  });
});

describe("isTurnWorking", () => {
  it("stays true while waiting or running activities, and stops once responding", () => {
    expect(isTurnWorking(makeTurn())).toBe(true);
    expect(isTurnWorking(makeTurn({ activities: [makeActivity("running")] }))).toBe(true);
    expect(
      isTurnWorking(
        makeTurn({
          assistantMessage: "Let me check...",
          activities: [makeActivity("running")],
        }),
      ),
    ).toBe(true);
    expect(
      isTurnWorking(
        makeTurn({
          assistantMessage: "Here is the answer.",
          activities: [makeActivity("completed")],
        }),
      ),
    ).toBe(false);
    expect(isTurnWorking(makeTurn({ assistantMessage: "Direct reply." }))).toBe(false);
    expect(isTurnWorking(makeTurn({ status: "completed" }))).toBe(false);
  });
});

describe("resolveLiveStepSummary", () => {
  it("prioritizes pending approvals, then running tools, then latest completed tool", () => {
    expect(resolveLiveStepSummary(makeTurn({ status: "completed" }))).toBeNull();
    expect(resolveLiveStepSummary(makeTurn())).toBeNull();
    expect(resolveLiveStepSummary(makeTurn({ activities: [makeActivity("running")] }))).toBe(
      "Running command",
    );
    expect(resolveLiveStepSummary(makeTurn({ activities: [makeActivity("completed")] }))).toBe(
      "Ran command",
    );
    expect(
      resolveLiveStepSummary(
        makeTurn({
          activities: [makeActivity("running")],
          approvals: [
            {
              id: ApprovalId.make("app-1"),
              turnId: TurnId.make("turn-1"),
              threadId: ThreadId.make("thread-1"),
              kind: "permission",
              title: "Run git push",
              status: "pending",
              options: [],
              createdAt: "2026-11-27T00:00:02.000Z",
            },
          ],
        }),
      ),
    ).toBe("Waiting on you · Run git push");
  });
});

describe("WorkProgress ticking summary markup", () => {
  it("keeps counting in the present tense when the reply streams after tools finish", () => {
    const html = renderToStaticMarkup(
      createElement(WorkProgress, {
        turn: makeTurn({
          startedAt: new Date(Date.now() - 12_500).toISOString(),
          assistantMessage: "Here is the answer.",
          activities: [makeActivity("completed")],
        }),
      }),
    );
    expect(html).toContain("Working for 12s");
    expect(html).not.toContain("Worked");
  });

  it("shows the stored duration once the turn settles", () => {
    const html = renderToStaticMarkup(
      createElement(WorkProgress, {
        turn: makeTurn({
          status: "interrupted",
          startedAt: "2026-11-27T00:00:00.000Z",
          durationMs: 13_200,
        }),
      }),
    );
    expect(html).toContain("Stopped after 13s");
  });

  it("renders per-digit slots inside a unified shimmer wrapper while running and settles cleanly", () => {
    const startedAt = new Date(Date.now() - 12_500).toISOString();
    const liveHtml = renderToStaticMarkup(
      createElement(WorkProgress, { turn: makeTurn({ startedAt }) }),
    );
    expect(liveHtml).toContain("work-shimmer");
    expect(liveHtml).toContain("Working for");
    expect(liveHtml).toContain("inline-grid");

    const settledHtml = renderToStaticMarkup(
      createElement(WorkProgress, {
        turn: makeTurn({
          status: "completed",
          assistantMessage: "Done",
          durationMs: 12_500,
        }),
      }),
    );
    expect(settledHtml).toContain("work-shimmer-settled");
    expect(settledHtml).toContain("Worked for 12s");
  });
});
