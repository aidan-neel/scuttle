import { describe, expect, test } from "bun:test";
import { ActivityId, TurnId } from "@scuttle/shared/ids";
import { makeLiveTracker } from "../../src/services/live/liveTracker.ts";
import { activity, makeBus, NOW, running, THREAD, TURN } from "../support/liveFixtures.ts";

const SLEEP_STARTED = "2026-12-04T10:00:05.000Z";

const sleep = activity({
  activeLabel: "Wait five minutes",
  detail: "sleep 300",
  startedAt: SLEEP_STARTED,
});

const search = activity({
  id: ActivityId.make("activity-2"),
  kind: "search",
  label: "Searched",
  activeLabel: "Search the repo",
  detail: "liveReducer",
  startedAt: "2026-12-04T10:00:06.000Z",
});

const trackerWith = () => {
  const bus = makeBus();
  const tracker = makeLiveTracker({ eventBus: bus, now: () => Date.parse(NOW) });
  bus.publishSync({ kind: "thread.upserted", thread: running });
  bus.publishSync({ kind: "turn.activity", activity: sleep });
  bus.publishSync({ kind: "turn.activity", activity: search });
  bus.publishSync({
    kind: "turn.activity",
    activity: { ...search, status: "completed", completedAt: "2026-12-04T10:00:08.000Z" },
  });
  return { bus, tracker };
};

describe("live activity with parallel tool calls", () => {
  test("a command still running shows again when a parallel call ends, through streamed text", () => {
    const { bus, tracker } = trackerWith();
    bus.publishSync({
      kind: "turn.delta",
      threadId: THREAD,
      turnId: TURN,
      channel: "thinking",
      delta: "While that waits",
    });
    bus.publishSync({
      kind: "turn.delta",
      threadId: THREAD,
      turnId: TURN,
      channel: "assistant",
      delta: "Still waiting",
    });
    expect(tracker.snapshot()[0]?.activity).toMatchObject({
      kind: "tool",
      activityId: sleep.id,
      since: SLEEP_STARTED,
      phrase: "Running sleep 300",
      note: "Wait five minutes",
    });
    tracker.dispose();
  });

  test("once the command ends too, streamed text reads as writing the reply", () => {
    const { bus, tracker } = trackerWith();
    bus.publishSync({
      kind: "turn.activity",
      activity: { ...sleep, status: "completed", completedAt: "2026-12-04T10:05:05.000Z" },
    });
    bus.publishSync({
      kind: "turn.delta",
      threadId: THREAD,
      turnId: TURN,
      channel: "assistant",
      delta: "Done waiting",
    });
    expect(tracker.snapshot()[0]?.activity).toEqual({ kind: "writing", since: NOW });
    tracker.dispose();
  });

  test("a call left running by an earlier turn is not shown in the next one", () => {
    const { bus, tracker } = trackerWith();
    const nextTurn = activity({
      id: ActivityId.make("activity-3"),
      turnId: TurnId.make("turn-2"),
      detail: "bun test",
    });
    bus.publishSync({ kind: "turn.activity", activity: nextTurn });
    bus.publishSync({
      kind: "turn.activity",
      activity: { ...nextTurn, status: "completed", completedAt: "2026-12-04T10:00:20.000Z" },
    });
    expect(tracker.snapshot()[0]?.activity).toEqual({
      kind: "thinking",
      since: "2026-12-04T10:00:20.000Z",
    });
    tracker.dispose();
  });
});
