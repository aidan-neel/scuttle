import { createWorkspaceController } from "../../src/lib/workspaceController.ts";
import { EnvironmentId } from "@scuttle/contracts";
import { describe, expect, test } from "bun:test";
import type { LiveActivity, ServerPushEvent, ThreadLive } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { createLiveStore, LIVE_TAPE_LIMIT } from "../../src/lib/liveStore.ts";

const NOW = Date.parse("2026-12-04T10:05:00.000Z");
const LEAD = ThreadId.make("lead");

const live = (activity: LiveActivity, threadId = LEAD): ThreadLive => ({
  threadId,
  turnStartedAt: "2026-12-04T10:00:00.000Z",
  roundStartedAt: "2026-12-04T10:00:00.000Z",
  activity,
});

const thinking = live({ kind: "thinking", since: "2026-12-04T10:00:00.000Z" });
const writing = live({ kind: "writing", since: "2026-12-04T10:01:00.000Z" });
const push = (value: ThreadLive): ServerPushEvent => ({ kind: "thread.live", live: value });

describe("createLiveStore", () => {
  test("a loaded snapshot records each thread's current step at the time it began", () => {
    const store = createLiveStore(() => NOW);
    store.seed([thinking]);
    expect(store.getState().byThread.get(LEAD)).toBe(thinking);
    expect(store.getState().tape).toMatchObject([
      {
        threadId: LEAD,
        kind: "thinking",
        phrase: "Thinking",
        at: Date.parse(thinking.activity.since),
      },
    ]);
    expect(store.lastEventAt(LEAD)).toBe(NOW);
  });

  test("reseeding with an unchanged step adds nothing to the tape", () => {
    const store = createLiveStore(() => NOW);
    store.seed([thinking]);
    store.seed([thinking]);
    expect(store.getState().tape).toHaveLength(1);
  });

  test("a live push records a transition once and keeps the latest state", () => {
    const store = createLiveStore(() => NOW);
    store.applyEvents([push(thinking), push(writing), push(writing)]);
    expect(store.getState().byThread.get(LEAD)).toBe(writing);
    expect(store.getState().tape.map((entry) => entry.kind)).toEqual(["thinking", "writing"]);
  });

  test("streamed text marks the thread as alive without re-rendering subscribers", () => {
    let clock = NOW;
    const store = createLiveStore(() => clock);
    store.applyEvents([push(thinking)]);
    let renders = 0;
    store.subscribe(() => {
      renders += 1;
    });
    clock += 5_000;
    store.applyEvents([
      {
        kind: "turn.delta",
        threadId: LEAD,
        turnId: TurnId.make("t"),
        channel: "assistant",
        delta: "x",
      },
    ]);
    expect(store.lastEventAt(LEAD)).toBe(clock);
    expect(renders).toBe(0);
  });

  test("a step that leaves the questions alone keeps the blocked threads' identity", () => {
    const worker = ThreadId.make("worker");
    const asking = live({
      kind: "blocked",
      since: "2026-12-04T10:02:00.000Z",
      approvalId: ApprovalId.make("ask-1"),
      approvalKind: "question",
      phrase: "Which port?",
    });
    const store = createLiveStore(() => NOW);
    store.applyEvents([push(asking)]);
    const { blocked, tape } = store.getState();

    store.applyEvents([push(live(thinking.activity, worker))]);
    expect(store.getState().blocked).toBe(blocked);
    expect(store.getState().tape).not.toBe(tape);

    store.applyEvents([push(writing)]);
    expect(blocked.get(LEAD)).toBe(asking);
    expect(store.getState().blocked.size).toBe(0);
  });

  test("a repeated step keeps the tape's identity", () => {
    const store = createLiveStore(() => NOW);
    store.applyEvents([push(thinking)]);
    const { tape } = store.getState();

    store.applyEvents([push({ ...thinking, roundStartedAt: "2026-12-04T10:03:00.000Z" })]);

    expect(store.getState().tape).toBe(tape);
  });

  test("a deleted thread drops its live state", () => {
    const store = createLiveStore(() => NOW);
    store.applyEvents([push(thinking)]);
    store.applyEvents([{ kind: "thread.deleted", threadId: LEAD }]);
    expect(store.getState().byThread.has(LEAD)).toBe(false);
    expect(store.lastEventAt(LEAD)).toBeUndefined();
  });

  test("the tape keeps only the newest entries", () => {
    const store = createLiveStore(() => NOW);
    const events = Array.from({ length: LIVE_TAPE_LIMIT + 5 }, (_, index) =>
      push(
        live({ kind: "thinking", since: "2026-12-04T10:00:00.000Z" }, ThreadId.make(`t${index}`)),
      ),
    );
    store.applyEvents(events);
    expect(store.getState().tape).toHaveLength(LIVE_TAPE_LIMIT);
    expect(store.getState().tape.at(-1)?.threadId).toBe(ThreadId.make(`t${LIVE_TAPE_LIMIT + 4}`));
  });
});

test("local and env:studio keep independent snapshots, event clocks and live tapes", () => {
  const local = createWorkspaceController({ kind: "local" }).liveStore;
  const studio = createWorkspaceController({
    kind: "remote",
    environmentId: EnvironmentId.make("studio"),
  }).liveStore;
  local.seed([thinking]);
  studio.seed([writing]);
  expect(local.getState().byThread.get(LEAD)).toBe(thinking);
  expect(studio.getState().byThread.get(LEAD)).toBe(writing);

  studio.applyEvents([{ kind: "thread.deleted", threadId: LEAD }]);
  expect(studio.lastEventAt(LEAD)).toBeUndefined();
  expect(local.lastEventAt(LEAD)).toBeDefined();
  local.applyEvents([push(writing)]);
  expect(studio.getState().byThread.size).toBe(0);
  expect(studio.getState().tape.map((entry) => entry.kind)).toEqual(["writing"]);
  studio.seed([]);
  expect(local.getState().byThread.get(LEAD)).toBe(writing);
  local.seed([]);
});
