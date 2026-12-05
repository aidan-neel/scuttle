import { describe, expect, test } from "bun:test";
import type {
  ActivityItem,
  PendingApproval,
  ServerPushEvent,
  Thread,
  ThreadLive,
  ThreadTurn,
} from "@scuttle/contracts";
import {
  ActivityId,
  ApprovalId,
  ProjectId,
  ProviderId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import { nextLive } from "../../src/services/live/liveReducer.ts";
import { makeLiveTracker } from "../../src/services/live/liveTracker.ts";

const THREAD = ThreadId.make("thread-1");
const TURN = TurnId.make("turn-1");
const STARTED = "2026-12-04T10:00:00.000Z";
const NOW = "2026-12-04T10:00:30.000Z";

const thread = (status: Thread["status"]): Thread => ({
  id: THREAD,
  projectId: ProjectId.make("project-1"),
  projectName: "scuttle",
  title: "Bench rerun",
  runtime: "local",
  branch: "main",
  cwd: "/repo",
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "opus" },
  runtimeMode: "auto",
  interactionMode: "default",
  status,
  createdAt: STARTED,
  updatedAt: STARTED,
});

const running = thread({ kind: "running", startedAt: STARTED, phase: "thinking" });

const activity = (overrides: Partial<ActivityItem> = {}): ActivityItem => ({
  id: ActivityId.make("activity-1"),
  turnId: TURN,
  threadId: THREAD,
  kind: "command",
  label: "Ran tests",
  activeLabel: "Run the unit tests",
  detail: "bun test --filter live",
  status: "running",
  startedAt: "2026-12-04T10:00:05.000Z",
  ...overrides,
});

const approval = (
  status: PendingApproval["status"],
  overrides: Partial<PendingApproval> = {},
): PendingApproval => ({
  id: ApprovalId.make("approval-1"),
  threadId: THREAD,
  turnId: TURN,
  kind: "permission",
  title: "Run bun test",
  options: [],
  status,
  createdAt: "2026-12-04T10:00:10.000Z",
  ...overrides,
});

const turn = (status: ThreadTurn["status"]): ThreadTurn => ({
  id: TURN,
  threadId: THREAD,
  userMessage: "go",
  assistantMessage: "",
  thinkingText: "",
  status,
  startedAt: STARTED,
  completedAt: "2026-12-04T10:06:40.000Z",
  durationMs: 400_000,
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "opus" },
  activities: [],
  approvals: [],
});

const startLiveAt = (startedAt: string): ThreadLive => ({
  threadId: THREAD,
  turnStartedAt: startedAt,
  roundStartedAt: startedAt,
  activity: { kind: "thinking", since: startedAt },
});

const reduce = (events: ReadonlyArray<ServerPushEvent>, start?: ThreadLive) =>
  events.reduce<ThreadLive | undefined>((live, event) => nextLive(live, event, NOW), start);

describe("nextLive", () => {
  test("a running thread starts thinking from the turn start", () => {
    expect(reduce([{ kind: "thread.upserted", thread: running }])?.activity).toEqual({
      kind: "thinking",
      since: STARTED,
    });
  });

  test("a running shell call becomes the tool phrase, and its description rides as the note", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "turn.activity", activity: activity() },
    ]);
    expect(live?.activity).toEqual({
      kind: "tool",
      since: "2026-12-04T10:00:05.000Z",
      activityId: ActivityId.make("activity-1"),
      activityKind: "command",
      phrase: "Running bun test",
      note: "Run the unit tests",
    });
  });

  test("finishing the current tool drops its note and goes back to thinking", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "turn.activity", activity: activity() },
      {
        kind: "turn.activity",
        activity: activity({ status: "completed", completedAt: "2026-12-04T10:00:20.000Z" }),
      },
    ]);
    expect(live?.activity).toEqual({ kind: "thinking", since: "2026-12-04T10:00:20.000Z" });
  });

  test("streamed reply text after thinking reads as writing", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "turn.delta", threadId: THREAD, turnId: TURN, channel: "assistant", delta: "On it" },
    ]);
    expect(live?.activity).toEqual({ kind: "writing", since: NOW });
  });

  test("a further delta returns the same state, so nothing is pushed", () => {
    const writing = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "turn.delta", threadId: THREAD, turnId: TURN, channel: "assistant", delta: "On" },
    ]);
    const delta: ServerPushEvent = {
      kind: "turn.delta",
      threadId: THREAD,
      turnId: TURN,
      channel: "assistant",
      delta: " it",
    };
    expect(nextLive(writing, delta, NOW)).toBe(writing);
  });

  const runningTool: ThreadLive["activity"] = {
    kind: "tool",
    since: NOW,
    activityId: ActivityId.make("activity-1"),
    activityKind: "command",
    phrase: "Running bun test",
    note: "Run the unit tests",
  };

  test("the thread's own pending approval blocks it and remembers the waiting command", () => {
    const blocked = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "turn.activity", activity: activity() },
      { kind: "approval.updated", approval: approval("pending") },
    ]);
    expect(blocked?.activity).toMatchObject({
      kind: "blocked",
      approvalKind: "permission",
      phrase: "Waiting for your OK · Run bun test",
      since: "2026-12-04T10:00:10.000Z",
      paused: { ...runningTool, since: "2026-12-04T10:00:05.000Z" },
    });
  });

  test("an answered question goes back to thinking, even with a tool paused", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "turn.activity", activity: activity() },
      { kind: "approval.updated", approval: approval("pending", { kind: "question" }) },
      { kind: "approval.updated", approval: approval("resolved", { kind: "question" }) },
    ]);
    expect(live?.activity).toEqual({ kind: "thinking", since: NOW });
  });

  test("allowing a blocked command resumes it as running from the allow, not thinking", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "turn.activity", activity: activity() },
      { kind: "approval.updated", approval: approval("pending") },
      { kind: "approval.updated", approval: approval("resolved", { selectedOptionId: "allow" }) },
    ]);
    expect(live?.activity).toEqual(runningTool);
  });

  test("denying or dismissing a blocked command goes back to thinking", () => {
    for (const resolved of [
      approval("resolved", { selectedOptionId: "decline" }),
      approval("resolved", { selectedOptionId: "__dismissed__", dismissed: true }),
    ]) {
      const live = reduce([
        { kind: "thread.upserted", thread: running },
        { kind: "turn.activity", activity: activity() },
        { kind: "approval.updated", approval: approval("pending") },
        { kind: "approval.updated", approval: resolved },
      ]);
      expect(live?.activity).toEqual({ kind: "thinking", since: NOW });
    }
  });

  test("a command that starts while its approval is pending runs once allowed", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "approval.updated", approval: approval("pending") },
      { kind: "turn.activity", activity: activity() },
      { kind: "approval.updated", approval: approval("resolved", { selectedOptionId: "accept" }) },
    ]);
    expect(live?.activity).toEqual(runningTool);
  });

  test("a finished turn settles with its outcome and worked time", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "turn.upserted", turn: turn("interrupted") },
    ]);
    expect(live?.activity).toEqual({
      kind: "settled",
      since: "2026-12-04T10:06:40.000Z",
      outcome: "stopped",
      workedMs: 400_000,
    });
  });

  test("a wake-up turn keeps the user's round, so the round's work time is reported", () => {
    const wakeStart = "2026-12-04T10:10:00.000Z";
    const wake: ThreadTurn = {
      ...turn("running"),
      id: TurnId.make("turn-wake"),
      origin: "system",
      startedAt: wakeStart,
    };
    const live = reduce([
      { kind: "turn.upserted", turn: turn("running") },
      { kind: "turn.upserted", turn: turn("completed") },
      { kind: "turn.upserted", turn: wake },
      {
        kind: "turn.upserted",
        turn: {
          ...wake,
          status: "completed",
          completedAt: "2026-12-04T10:10:20.000Z",
          durationMs: 20_000,
        },
      },
    ]);
    expect(live).toMatchObject({
      turnStartedAt: wakeStart,
      roundStartedAt: STARTED,
      activity: { kind: "settled", outcome: "done", workedMs: 620_000 },
    });
  });

  test("a new user turn starts a new round", () => {
    const later = "2026-12-04T11:00:00.000Z";
    const live = reduce(
      [
        { kind: "turn.upserted", turn: turn("completed") },
        { kind: "turn.upserted", turn: { ...turn("running"), startedAt: later } },
      ],
      startLiveAt(STARTED),
    );
    expect(live).toMatchObject({ turnStartedAt: later, roundStartedAt: later });
  });

  test("an idle thread settles as done when no turn event arrived", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "thread.upserted", thread: thread({ kind: "idle" }) },
    ]);
    expect(live?.activity).toEqual({
      kind: "settled",
      since: NOW,
      outcome: "done",
      workedMs: 30_000,
    });
  });

  test("a deleted thread has no live state", () => {
    const live = reduce([
      { kind: "thread.upserted", thread: running },
      { kind: "thread.deleted", threadId: THREAD },
    ]);
    expect(live).toBeUndefined();
  });

  test("unrelated events keep the same state", () => {
    const live = reduce([{ kind: "thread.upserted", thread: running }]);
    expect(nextLive(live, { kind: "perf.settings.updated", trackingEnabled: true }, NOW)).toBe(
      live,
    );
  });
});

const makeBus = () => {
  const listeners = new Set<(event: ServerPushEvent) => void>();
  const published: Array<ServerPushEvent> = [];
  return {
    published,
    publishSync: (event: ServerPushEvent) => {
      published.push(event);
      for (const listener of listeners) listener(event);
    },
    subscribe: (listener: (event: ServerPushEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

const livePushes = (events: ReadonlyArray<ServerPushEvent>) =>
  events.flatMap((event) => (event.kind === "thread.live" ? [event.live] : []));

describe("makeLiveTracker", () => {
  test("pushes thread.live only when the derived state changes", () => {
    const bus = makeBus();
    const tracker = makeLiveTracker({ eventBus: bus, now: () => Date.parse(NOW) });
    bus.publishSync({ kind: "thread.upserted", thread: running });
    bus.publishSync({ kind: "thread.upserted", thread: running });
    for (const delta of ["a", "b", "c"]) {
      bus.publishSync({
        kind: "turn.delta",
        threadId: THREAD,
        turnId: TURN,
        channel: "assistant",
        delta,
      });
    }
    expect(livePushes(bus.published).map((live) => live.activity.kind)).toEqual([
      "thinking",
      "writing",
    ]);
    expect(tracker.snapshot()).toHaveLength(1);
    tracker.dispose();
  });

  test("a hidden turn answering a worker never shows as live", () => {
    const bus = makeBus();
    const tracker = makeLiveTracker({ eventBus: bus, now: () => Date.parse(NOW) });
    bus.publishSync({ kind: "thread.upserted", thread: running });
    bus.publishSync({ kind: "turn.upserted", turn: turn("completed") });
    const [settled] = tracker.snapshot();
    if (settled === undefined) throw new Error("The finished turn left no live state");
    const pushesBefore = livePushes(bus.published).length;
    const bounceStart = "2026-12-04T10:07:00.000Z";
    const bounce: ThreadTurn = {
      ...turn("running"),
      id: TurnId.make("turn-bounce"),
      origin: "bounce",
      startedAt: bounceStart,
    };
    bus.publishSync({
      kind: "thread.upserted",
      thread: thread({ kind: "running", startedAt: bounceStart, phase: "thinking" }),
    });
    bus.publishSync({ kind: "turn.upserted", turn: bounce });
    bus.publishSync({ kind: "turn.activity", activity: activity({ turnId: bounce.id }) });
    bus.publishSync({ kind: "turn.upserted", turn: { ...bounce, status: "completed" } });
    bus.publishSync({ kind: "thread.upserted", thread: thread({ kind: "idle" }) });
    expect(livePushes(bus.published)).toHaveLength(pushesBefore);
    expect(tracker.snapshot()).toEqual([settled]);
    tracker.dispose();
  });

  test("a turn after a hidden one shows again, even if the hidden one never reported its end", () => {
    const bus = makeBus();
    const tracker = makeLiveTracker({ eventBus: bus, now: () => Date.parse(NOW) });
    const bounce: ThreadTurn = {
      ...turn("running"),
      id: TurnId.make("turn-bounce"),
      origin: "bounce",
    };
    bus.publishSync({ kind: "turn.upserted", turn: bounce });
    const nextStart = "2026-12-04T10:09:00.000Z";
    bus.publishSync({ kind: "turn.upserted", turn: { ...turn("running"), startedAt: nextStart } });
    expect(tracker.snapshot()[0]).toMatchObject({
      turnStartedAt: nextStart,
      activity: { kind: "thinking" },
    });
    tracker.dispose();
  });

  test("command output becomes a bounded tail, coalesced to one push per interval", async () => {
    const bus = makeBus();
    let clock = Date.parse(NOW);
    const tracker = makeLiveTracker({ eventBus: bus, now: () => clock, outputPushMs: 20 });
    bus.publishSync({ kind: "thread.upserted", thread: running });
    bus.publishSync({ kind: "turn.activity", activity: activity() });
    const before = livePushes(bus.published).length;

    tracker.recordOutput(THREAD, "activity-1", "line 1\nline 2\n", "append");
    tracker.recordOutput(THREAD, "activity-1", "line 3\nline 4\nline 5 part", "append");
    expect(livePushes(bus.published).length - before).toBe(1);

    clock += 25;
    await Bun.sleep(40);
    const last = livePushes(bus.published).at(-1);
    expect(last?.activity).toMatchObject({
      kind: "tool",
      output: { lines: 5, tail: ["line 3", "line 4", "line 5 part"] },
    });
    tracker.dispose();
  });

  test("output for a tool that is no longer current is ignored", () => {
    const bus = makeBus();
    const tracker = makeLiveTracker({ eventBus: bus, now: () => Date.parse(NOW) });
    bus.publishSync({ kind: "thread.upserted", thread: running });
    bus.publishSync({ kind: "turn.activity", activity: activity() });
    bus.publishSync({ kind: "turn.activity", activity: activity({ status: "completed" }) });
    const before = bus.published.length;
    tracker.recordOutput(THREAD, "activity-1", "late\n", "append");
    expect(bus.published.length).toBe(before);
    tracker.dispose();
  });

  test("an allowed command counts its output from the first line", () => {
    const bus = makeBus();
    const tracker = makeLiveTracker({ eventBus: bus, now: () => Date.parse(NOW), outputPushMs: 0 });
    bus.publishSync({ kind: "thread.upserted", thread: running });
    bus.publishSync({ kind: "turn.activity", activity: activity() });
    bus.publishSync({ kind: "approval.updated", approval: approval("pending") });
    bus.publishSync({
      kind: "approval.updated",
      approval: approval("resolved", { selectedOptionId: "allow" }),
    });
    tracker.recordOutput(THREAD, "activity-1", "line 1\nline 2\n", "append");
    const [live] = tracker.snapshot();
    expect(live?.activity).toMatchObject({ output: { lines: 2, tail: ["line 1", "line 2"] } });
    tracker.dispose();
  });

  test("replace-mode output resets the count, as ACP resends whole content", () => {
    const bus = makeBus();
    const tracker = makeLiveTracker({ eventBus: bus, now: () => Date.parse(NOW), outputPushMs: 0 });
    bus.publishSync({ kind: "thread.upserted", thread: running });
    bus.publishSync({ kind: "turn.activity", activity: activity() });
    tracker.recordOutput(THREAD, "activity-1", "a\nb\n", "replace");
    tracker.recordOutput(THREAD, "activity-1", "a\nb\nc", "replace");
    const [live] = tracker.snapshot();
    expect(live?.activity).toMatchObject({ output: { lines: 3, tail: ["a", "b", "c"] } });
    tracker.dispose();
  });
});
