import { describe, expect, it } from "bun:test";
import type { ActivityItem, ModelSelection, ServerPushEvent, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { createWsEventBatcher } from "../src/wsEventBatcher.ts";

const THREAD = ThreadId.make("thread-1");
const TURN = TurnId.make("turn-1");

const MODEL_SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude-default"),
  providerKind: "claude",
  model: "sonnet",
};

const delta = (
  offset: number,
  text: string,
  channel: "assistant" | "thinking" = "assistant",
): ServerPushEvent => ({
  kind: "turn.delta",
  threadId: THREAD,
  turnId: TURN,
  channel,
  delta: text,
  offset,
});

const activity = (id: string, label: string): ActivityItem => ({
  id: ActivityId.make(id),
  turnId: TURN,
  threadId: THREAD,
  kind: "tool",
  label,
  activeLabel: label,
  status: "running",
  startedAt: "2026-12-13T10:00:00.000Z",
});

const activityEvent = (item: ActivityItem): ServerPushEvent => ({
  kind: "turn.activity",
  activity: item,
});

const turnUpserted = (): ServerPushEvent => {
  const turn: ThreadTurn = {
    id: TURN,
    threadId: THREAD,
    userMessage: "Run the tools",
    assistantMessage: "",
    thinkingText: "",
    status: "running",
    startedAt: "2026-12-13T10:00:00.000Z",
    modelSelection: MODEL_SELECTION,
    activities: [],
    approvals: [],
  };
  return { kind: "turn.upserted", turn };
};

const collect = () => {
  const sent: ServerPushEvent[] = [];
  const batcher = createWsEventBatcher((event) => sent.push(event));
  return { sent, batcher };
};

describe("WebSocket event batcher", () => {
  it("coalesces contiguous deltas for one channel into a single frame", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(delta(0, "Hello "));
    batcher.enqueue(delta(6, "world"));
    batcher.enqueue(delta(11, "!"));

    expect(sent).toEqual([]);
    batcher.flush();

    expect(sent).toEqual([
      {
        kind: "turn.delta",
        threadId: THREAD,
        turnId: TURN,
        channel: "assistant",
        delta: "Hello world!",
        offset: 0,
      },
    ]);
    batcher.dispose();
  });

  it("keeps a gap or a different channel as a separate frame", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(delta(0, "abc"));
    batcher.enqueue(delta(10, "gap"));
    batcher.enqueue(delta(13, "next", "thinking"));
    batcher.flush();

    expect(sent.map((event) => (event.kind === "turn.delta" ? event.delta : null))).toEqual([
      "abc",
      "gap",
      "next",
    ]);
    batcher.dispose();
  });

  it("replaces a repeated activity update with the latest state", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(activityEvent(activity("act-1", "Running")));
    batcher.enqueue(activityEvent({ ...activity("act-1", "Ran"), status: "completed" }));
    batcher.enqueue(activityEvent(activity("act-2", "Second tool")));
    batcher.flush();

    expect(sent).toHaveLength(2);
    const [first] = sent;
    expect(first?.kind === "turn.activity" ? first.activity.status : null).toBe("completed");
  });

  it("flushes buffered deltas before an ordering-sensitive event", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(delta(0, "partial"));
    batcher.enqueue(turnUpserted());

    expect(sent.map((event) => event.kind)).toEqual(["turn.delta", "turn.upserted"]);
    expect(sent[0]?.kind === "turn.delta" ? sent[0].delta : null).toBe("partial");
    batcher.dispose();
  });

  it("keeps a tool burst interleaved with deltas to one frame per activity and channel", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(activityEvent(activity("tool-1", "Read")));
    batcher.enqueue(activityEvent(activity("tool-2", "Grep")));
    batcher.enqueue(delta(0, "First "));
    batcher.enqueue(activityEvent({ ...activity("tool-1", "Read"), status: "completed" }));
    batcher.enqueue(delta(6, "second "));
    batcher.enqueue(activityEvent({ ...activity("tool-2", "Grep"), status: "completed" }));
    batcher.enqueue(delta(13, "third"));
    batcher.flush();

    expect(sent.map((event) => event.kind)).toEqual([
      "turn.activity",
      "turn.activity",
      "turn.delta",
    ]);
    expect(sent[0]?.kind === "turn.activity" ? sent[0].activity.status : null).toBe("completed");
    expect(sent[0]?.kind === "turn.activity" ? sent[0].activity.label : null).toBe("Read");
    expect(sent[1]?.kind === "turn.activity" ? sent[1].activity.status : null).toBe("completed");
    expect(sent[2]?.kind === "turn.delta" ? sent[2].delta : null).toBe("First second third");
    expect(sent[2]?.kind === "turn.delta" ? sent[2].offset : null).toBe(0);
    batcher.dispose();
  });

  it("keeps interleaved channels in their own delta slots", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(delta(0, "think", "thinking"));
    batcher.enqueue(delta(0, "answer"));
    batcher.enqueue(delta(5, "ing", "thinking"));
    batcher.enqueue(delta(6, " text"));
    batcher.flush();

    expect(
      sent.map((event) =>
        event.kind === "turn.delta" ? `${event.channel}:${event.delta}` : event.kind,
      ),
    ).toEqual(["thinking:thinking", "assistant:answer text"]);
    batcher.dispose();
  });

  it("flushes the whole queue in order before a non-coalescable event", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(activityEvent(activity("tool-1", "Read")));
    batcher.enqueue(delta(0, "text"));
    batcher.enqueue(turnUpserted());
    batcher.enqueue(delta(4, " after"));
    batcher.flush();

    expect(sent.map((event) => event.kind)).toEqual([
      "turn.activity",
      "turn.delta",
      "turn.upserted",
      "turn.delta",
    ]);
    expect(sent[1]?.kind === "turn.delta" ? sent[1].delta : null).toBe("text");
    expect(sent[3]?.kind === "turn.delta" ? sent[3].delta : null).toBe(" after");
    batcher.dispose();
  });

  it("delivers a coalesced frame on the flush timer", async () => {
    const sent: ServerPushEvent[] = [];
    const batcher = createWsEventBatcher((event) => sent.push(event), 2);
    batcher.enqueue(delta(0, "a"));
    batcher.enqueue(delta(1, "b"));

    await Bun.sleep(15);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind === "turn.delta" ? sent[0].delta : null).toBe("ab");
    batcher.dispose();
  });
});
