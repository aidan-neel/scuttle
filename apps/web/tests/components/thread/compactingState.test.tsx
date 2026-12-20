import { describe, expect, mock, test } from "bun:test";
import type { ActivityItem, ThreadLive } from "@scuttle/contracts";
import { ActivityId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { ComposerContextPopover } from "@/components/home/ComposerContextPopover.tsx";
import { ThreadRow } from "@/components/shell/ThreadRow.tsx";
import type { ThreadRowActions } from "@/components/shell/ThreadRowMenu.tsx";
import { CompactingRow, resolveCompactingNotice } from "@/components/thread/CompactingRow.tsx";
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
    expect(html).toContain("Compacting session");
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("data-live-elapsed");
    expect(html).not.toContain("Context budget reached");
  });

  test("manual compaction has no elapsed time until the first live update", () => {
    const notice = resolveCompactingNotice({ live: undefined, turns: [], manualCompacting: true });
    if (notice === null) throw new Error("Missing compaction notice");
    const html = renderToStaticMarkup(<CompactingRow notice={notice} />);
    expect(html).toContain("Compacting session");
    expect(html).not.toContain("data-live-elapsed");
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
    expect(html).toContain("Compacting session");
    expect(html).not.toContain("Compacting context");
  });
});

describe("WorkProgress compaction presentation", () => {
  test("shows Compacting context directly on the collapsed running header", () => {
    const turn = makeTurn("thread-1", "turn-1", {
      status: "running",
      activities: [makeCompactionStep("running")],
    });
    const html = renderToStaticMarkup(<WorkProgress turn={turn} />);
    expect(html).toContain("data-work-compacting");
    expect(html).toContain("Compacting context");
    expect(html).not.toContain("Working for");
  });

  test("marks completed turns that compacted in both standalone and agent receipts", () => {
    const turn = makeTurn("thread-1", "turn-1", {
      status: "completed",
      completedAt: "2026-12-04T10:02:00.000Z",
      durationMs: 120_000,
      activities: [makeCompactionStep("completed", { durationMs: 30_000 })],
    });
    expect(renderToStaticMarkup(<WorkProgress turn={turn} />)).toContain("· compacted");
    expect(renderToStaticMarkup(<WorkProgress turn={turn} sender="Lead" />)).toContain(
      "Activity · compacted",
    );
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
