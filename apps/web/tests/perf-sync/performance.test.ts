import { createLiveStore, LIVE_TAPE_LIMIT } from "../../src/lib/liveStore.ts";
import { test, expect } from "bun:test";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import { createWorkspaceSync } from "../../src/lib/workspaceSync.ts";
import { selectFleetState } from "../../src/lib/useFleetThreads.ts";
import {
  createInitialWorkspaceState,
  reduceWorkspaceState,
} from "../../src/lib/workspaceReducer.ts";
import { touchThreadDetail } from "../../src/lib/threadDetailReducer.ts";
import { createTurnNotificationTracker } from "../../src/lib/turnNotifications.ts";
import { pollWhileVisible } from "../../src/lib/resourceCache.ts";
import { makeDetail, makeTurn, makeThread } from "../support/workspaceFixtures.ts";

const delta: ServerPushEvent = {
  kind: "turn.delta",
  threadId: ThreadId.make("t"),
  turnId: TurnId.make("a"),
  channel: "assistant",
  delta: "hello",
};

test("socket-first startup loads once, buffers pushes, and reloads on reconnect", async () => {
  let calls = 0;
  const seen: ServerPushEvent[] = [];
  const sync = createWorkspaceSync({
    fetchWorkspace: async () => {
      calls++;
      return true;
    },
    onDispatchBatch: (events) => seen.push(...events),
  });
  sync.start();
  sync.handleWsOpen({ isReconnect: false });
  sync.handleWsEvents([delta]);
  expect(seen).toHaveLength(0);
  await Promise.resolve();
  expect(seen).toEqual([delta]);
  expect(calls).toBe(1);
  sync.handleWsOpen({ isReconnect: true });
  await Promise.resolve();
  expect(calls).toBe(2);
  sync.dispose();
});

test("fleet views retain snapshots on streamed text, and target ignores unrelated summaries", () => {
  const before = reduceWorkspaceState(createInitialWorkspaceState(), {
    kind: "threadDetailLoaded",
    detail: makeDetail("t", [makeTurn("t", "a")]),
  });
  const after = reduceWorkspaceState(before, { kind: "pushBatch", events: [delta] });
  expect(after.threadDetails.t?.turns[0]?.assistantMessage).toBe("hello");
  for (const view of ["agents", "threads", "counts", "target"] as const) {
    const snapshot = selectFleetState(before, view, "t");
    expect(selectFleetState(after, view, "t", snapshot)).toBe(snapshot);
    const other = { ...after, threads: [...after.threads, makeThread("other")] };
    expect(selectFleetState(other, view, "t", snapshot) === snapshot).toBe(
      view === "agents" || view === "target",
    );
    const changed = { ...after, threads: [makeThread("t", { title: "changed" })] };
    expect(selectFleetState(changed, view, "t", snapshot) === snapshot).toBe(view === "agents");
  }
});

test("byte budget evicts oldest inactive detail and pins an oversized active thread", () => {
  const text = "x".repeat(9 * 1024 * 1024);
  const big = (id: string) => makeDetail(id, [makeTurn(id, "a", { assistantMessage: text })]);
  const active = makeDetail("active");
  const next = touchThreadDetail({ active, old: big("old") }, "new", big("new"), "active");
  expect(Object.keys(next)).toEqual(["active", "new"]);
  const huge = makeDetail("active", [makeTurn("active", "a", { assistantMessage: text + text })]);
  expect(Object.keys(touchThreadDetail(next, "active", huge, "active"))).toEqual(["active"]);
});

test("deltas skip notification context and indexing", () => {
  const fail = (): never => {
    throw Error("unexpected notification work");
  };
  expect(
    createTurnNotificationTracker().evaluateEvents([delta], {
      activeThreadId: null,
      get threads() {
        return fail();
      },
      isWindowFocused: fail,
    }),
  ).toEqual([]);
});

test("polling pauses while hidden, revalidates on return and cleans up", async () => {
  const page = Object.assign(new EventTarget(), { hidden: true });
  let ticks = 0;
  let resumes = 0;
  const stop = pollWhileVisible(
    () => ticks++,
    5,
    () => resumes++,
    page,
  );
  try {
    await Bun.sleep(20);
    expect(ticks).toBe(0);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    expect(resumes).toBe(1);
    await Bun.sleep(30);
    expect(ticks).toBeGreaterThan(0);
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    const previous = ticks;
    await Bun.sleep(20);
    expect(ticks).toBe(previous);
  } finally {
    stop();
  }
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(resumes).toBe(1);
});

test("settled history is bounded without removing current live activity", () => {
  const store = createLiveStore();
  const since = "2026-12-04T10:00:00.000Z";
  const timing = { turnStartedAt: since, roundStartedAt: since };
  store.seed([
    { ...timing, threadId: ThreadId.make("active"), activity: { kind: "thinking", since } },
  ]);
  for (let i = 0; i <= LIVE_TAPE_LIMIT; i++) {
    const threadId = ThreadId.make("done-" + i);
    store.applyEvents([
      {
        kind: "thread.live",
        live: {
          ...timing,
          threadId,
          activity: { kind: "settled", since, outcome: "done", workedMs: 10 },
        },
      },
    ]);
    expect(store.lastEventAt(threadId)).toBeUndefined();
  }
  expect(store.getState().byThread.size).toBe(LIVE_TAPE_LIMIT + 1);
  expect(store.getState().byThread.has("done-0")).toBe(false);
  expect(store.getState().byThread.has("active")).toBe(true);
  store.seed([]);
  expect(store.lastEventAt("active")).toBeUndefined();
});
