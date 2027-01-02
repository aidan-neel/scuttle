import { describe, expect, mock, test } from "bun:test";
import type { ActivityItem, ThreadLive } from "@scuttle/contracts";
import { ActivityId, ThreadId, TurnId } from "@scuttle/shared/ids";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ComposerContextPopover } from "@/components/home/ComposerContextPopover.tsx";
import { ThreadRow } from "@/components/shell/ThreadRow.tsx";
import type { ThreadRowActions } from "@/components/shell/ThreadRowMenu.tsx";
import {
  CompactingNoticeContext,
  CompactingRow,
  resolveCompactingNotice,
} from "@/components/thread/CompactingRow.tsx";
import { WorkProgress } from "@/components/thread/WorkProgress.tsx";
import { createLiveStore, LiveStoreContext } from "@/lib/liveStore.ts";
import { makeThread, makeTurn, TEST_TIME } from "../../support/workspaceFixtures.ts";

const makeCompactionStep = (
  status: ActivityItem["status"],
  overrides: Partial<ActivityItem> = {},
): ActivityItem => ({
  id: ActivityId.make("compact-1"),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "compaction",
  label: "Compacted context",
  activeLabel: "Compacting context",
  status,
  startedAt: TEST_TIME,
  ...overrides,
});

const makeActions = (): ThreadRowActions => ({
  open: mock(),
  settle: mock(),
  stop: mock(),
  remove: mock(),
  rename: mock(),
  openWorkers: mock(),
  moveEnvironment: mock(),
  promoteToBot: mock(),
  organize: mock(),
  snooze: mock(),
});

describe("resolveCompactingNotice and CompactingRow", () => {
  test("surfaces server rollover stages and reasons", () => {
    const live: ThreadLive = {
      threadId: ThreadId.make("thread-1"),
      turnStartedAt: TEST_TIME,
      roundStartedAt: TEST_TIME,
      activity: {
        kind: "compacting",
        since: TEST_TIME,
        reason: "budget",
        stage: "summarizing",
      },
    };
    const notice = resolveCompactingNotice({ live, turns: [] });
    expect(notice).toMatchObject({
      detail: expect.stringContaining("Context budget reached"),
      source: "rollover",
      since: TEST_TIME,
    });

    if (notice === null) throw new Error("Missing compaction notice");
    const html = renderToStaticMarkup(<CompactingRow notice={notice} />);
    expect(html).toContain('data-compacting-banner="rollover"');
    expect(html).toContain("Compacting context");
    expect(html).toContain(" · ");
    expect(html).not.toContain("Context budget reached");
  });

  test("manual compaction has no elapsed time until the first live update", () => {
    const notice = resolveCompactingNotice({ live: undefined, turns: [], manualCompacting: true });
    if (notice === null) throw new Error("Missing compaction notice");
    const html = renderToStaticMarkup(<CompactingRow notice={notice} />);
    expect(html).toContain("Compacting context");
    expect(html).not.toContain(" · ");
  });

  test("surfaces mid-turn provider compaction activities", () => {
    const turn = makeTurn("thread-1", "turn-1", {
      status: "running",
      activities: [makeCompactionStep("running")],
    });
    const notice = resolveCompactingNotice({ live: undefined, turns: [turn] });
    expect(notice).toMatchObject({
      source: "provider",
      since: TEST_TIME,
    });

    if (notice === null) throw new Error("Missing compaction notice");
    const html = renderToStaticMarkup(<CompactingRow notice={notice} />);
    expect(html).toContain('data-compacting-banner="provider"');
    expect(html).toContain("Compacting context");
  });
});

describe("WorkProgress compaction presentation", () => {
  const running = makeTurn("thread-1", "turn-1", {
    status: "running",
    activities: [makeCompactionStep("running")],
  });
  const whileCompacting = (row: ReactNode) =>
    renderToStaticMarkup(
      <CompactingNoticeContext
        value={resolveCompactingNotice({ live: undefined, turns: [running] })}
      >
        {row}
      </CompactingNoticeContext>,
    );

  test("gives a thread's running row over to the one notice, announced once without its clock", () => {
    const html = whileCompacting(<WorkProgress turn={running} />);

    expect(html.match(/data-compacting-banner/g)).toHaveLength(1);
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toMatch(
      /role="status"[^>]*><span class="sr-only">Compacting context<\/span><span aria-hidden="true"/,
    );
    expect(html).toMatch(/data-work-head="" inert="" class="[^"]*opacity-0/);
  });

  test("leaves the notice to the end of a lead's chat, whose row sits above its messages", () => {
    const html = whileCompacting(<WorkProgress turn={running} sender="Lead" />);

    expect(html).not.toContain("data-compacting-banner");
    expect(html).toMatch(/data-work-head="" inert="" class="[^"]*opacity-0/);
  });

  test("shows the working row again once the compaction ends, however it ends", () => {
    for (const status of ["completed", "failed"] as const) {
      const turn = { ...running, activities: [makeCompactionStep(status)] };
      const notice = resolveCompactingNotice({ live: undefined, turns: [turn] });
      const html = renderToStaticMarkup(
        <CompactingNoticeContext value={notice}>
          <WorkProgress turn={turn} />
        </CompactingNoticeContext>,
      );

      expect(html).toContain("Working for");
      expect(html).not.toContain("data-compacting-banner");
      expect(html).not.toContain("opacity-0");
    }
  });

  test("lists a finished compaction in the opened row only, and leaves a lead chat clean", () => {
    const turn = makeTurn("thread-1", "turn-1", {
      status: "completed",
      completedAt: "2026-12-04T10:02:00.000Z",
      durationMs: 120_000,
      activities: [makeCompactionStep("completed", { durationMs: 30_000 })],
    });
    const html = renderToStaticMarkup(<WorkProgress turn={turn} />);
    expect(html).toContain("Worked for");
    expect(html).toContain("aria-expanded");
    expect(html).not.toContain("compacted");
    expect(renderToStaticMarkup(<WorkProgress turn={turn} sender="Lead" />)).toBe("");
  });
});

describe("ThreadRow and ComposerContextPopover compacting indicators", () => {
  test("shows Compacting on a sidebar thread row while live compaction is running", () => {
    const store = createLiveStore();
    store.seed([
      {
        threadId: ThreadId.make("thread-1"),
        turnStartedAt: TEST_TIME,
        roundStartedAt: TEST_TIME,
        activity: {
          kind: "compacting",
          since: TEST_TIME,
          reason: "budget",
          stage: "rolling-over",
        },
      },
    ]);
    const html = renderToStaticMarkup(
      <LiveStoreContext value={store}>
        <ThreadRow
          thread={makeThread("thread-1")}
          selected={false}
          unread={false}
          workerCount={0}
          promotable
          actions={makeActions()}
        />
      </LiveStoreContext>,
    );
    expect(html).toContain("data-thread-compacting");
    expect(html).toContain("Compacting");
  });

  test("marks ComposerContextPopover trigger while compacting", () => {
    const html = renderToStaticMarkup(
      <ComposerContextPopover
        usage={{
          usedTokens: 180_000,
          windowTokens: 1_000_000,
          compactAtTokens: 400_000,
          segments: [],
        }}
        compacting
      />,
    );
    expect(html).toContain("data-context-compacting");
    expect(html).toContain("Compacting context");
  });
});
