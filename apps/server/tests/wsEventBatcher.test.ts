import { describe, expect, it } from "bun:test";
import type {
  ActivityItem,
  ModelSelection,
  ServerPushEvent,
  ThreadLive,
  ThreadTurn,
} from "@scuttle/contracts";
import { ActivityId, ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { createWsEventBatcher, matchesSubscribeFilter } from "../src/wsEventBatcher.ts";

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

const turnUpserted = (status: ThreadTurn["status"] = "completed"): ServerPushEvent => {
  const turn: ThreadTurn = {
    id: TURN,
    threadId: THREAD,
    userMessage: "Run the tools",
    assistantMessage: status === "running" ? "" : "Ran them",
    thinkingText: "",
    status,
    startedAt: "2026-12-13T10:00:00.000Z",
    ...(status === "running"
      ? {}
      : { completedAt: "2026-12-13T10:01:00.000Z", durationMs: 60_000 }),
    modelSelection: MODEL_SELECTION,
    activities: [],
    approvals: [],
  };
  return { kind: "turn.upserted", turn };
};

const threadUpserted = (title: string): ServerPushEvent => ({
  kind: "thread.upserted",
  thread: {
    id: THREAD,
    projectId: ProjectId.make("project-1"),
    projectName: "Scuttle",
    title,
    runtime: "local",
    branch: "main",
    cwd: "/tmp/scuttle",
    modelSelection: MODEL_SELECTION,
    runtimeMode: "auto",
    interactionMode: "default",
    status: { kind: "running", startedAt: "2026-12-13T10:00:00.000Z", phase: "working" },
    createdAt: "2026-12-13T09:00:00.000Z",
    updatedAt: "2026-12-13T10:00:00.000Z",
  },
});

const live = (activity: ThreadLive["activity"]): ServerPushEvent => ({
  kind: "thread.live",
  live: {
    threadId: THREAD,
    turnStartedAt: "2026-12-13T10:00:00.000Z",
    roundStartedAt: "2026-12-13T10:00:00.000Z",
    activity,
  },
});

const runningTool = (id: string, phrase: string): ThreadLive["activity"] => ({
  kind: "tool",
  since: "2026-12-13T10:00:01.000Z",
  activityId: ActivityId.make(id),
  activityKind: "tool",
  phrase,
});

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

  it("flushes buffered deltas before a settled turn", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(delta(0, "partial"));
    batcher.enqueue(turnUpserted());

    expect(sent.map((event) => event.kind)).toEqual(["turn.delta", "turn.upserted"]);
    expect(sent[0]?.kind === "turn.delta" ? sent[0].delta : null).toBe("partial");
    batcher.dispose();
  });

  it("keeps a running turn snapshot in the queue and replaces it with the latest", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(turnUpserted("running"));
    batcher.enqueue(delta(0, "text"));
    batcher.flush();

    expect(sent.map((event) => event.kind)).toEqual(["turn.upserted", "turn.delta"]);
    batcher.dispose();
  });

  it("coalesces thread and live snapshots by their own ids", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(threadUpserted("First"));
    batcher.enqueue(live(runningTool("tool-1", "Reading")));
    batcher.enqueue(threadUpserted("Second"));
    batcher.enqueue(live(runningTool("tool-1", "Grepping")));
    batcher.flush();

    expect(sent.map((event) => event.kind)).toEqual(["thread.upserted", "thread.live"]);
    expect(sent[0]?.kind === "thread.upserted" ? sent[0].thread.title : null).toBe("Second");
    expect(sent[1]?.kind === "thread.live" ? sent[1].live.activity : null).toEqual(
      runningTool("tool-1", "Grepping"),
    );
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

  it("collapses a 50-tool burst with live snapshots to one frame per activity, one live, one delta", () => {
    const { sent, batcher } = collect();
    for (let index = 0; index < 50; index += 1) {
      const id = `tool-${index}`;
      batcher.enqueue(activityEvent(activity(id, `Tool ${index}`)));
      batcher.enqueue(live(runningTool(id, `Running ${index}`)));
      batcher.enqueue(delta(index, "x"));
      batcher.enqueue(activityEvent({ ...activity(id, `Tool ${index}`), status: "completed" }));
      batcher.enqueue(live({ kind: "writing", since: "2026-12-13T10:00:02.000Z" }));
    }
    batcher.flush();

    const kinds = sent.map((event) => event.kind);
    expect(sent).toHaveLength(52);
    expect(kinds.filter((kind) => kind === "turn.activity")).toHaveLength(50);
    expect(kinds.filter((kind) => kind === "thread.live")).toHaveLength(1);
    expect(kinds.filter((kind) => kind === "turn.delta")).toHaveLength(1);
    const merged = sent.find((event) => event.kind === "turn.delta");
    expect(merged?.kind === "turn.delta" ? merged.delta.length : 0).toBe(50);
    batcher.dispose();
  });

  it("flushes the whole queue in order before a settled turn", () => {
    const { sent, batcher } = collect();
    batcher.enqueue(delta(0, "before"));
    batcher.enqueue(live(runningTool("tool-1", "Reading")));
    batcher.enqueue(activityEvent(activity("tool-1", "Read")));
    batcher.enqueue(turnUpserted());
    batcher.flush();

    expect(sent.map((event) => event.kind)).toEqual([
      "turn.delta",
      "thread.live",
      "turn.activity",
      "turn.upserted",
    ]);
    expect(sent[3]?.kind === "turn.upserted" ? sent[3].turn.status : null).toBe("completed");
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

it("flushes before workspace changes and scopes worker notifications", () => {
  const events: ServerPushEvent[] = [
    { kind: "folders.changed" },
    { kind: "drive.changed", scope: "captain", scopeId: THREAD },
    { kind: "thread.asks.changed", threadId: THREAD },
    { kind: "thread.captain.changed", threadId: THREAD },
    { kind: "goals.changed", threadId: THREAD },
    { kind: "swarms.changed", threadId: THREAD },
    { kind: "subagents.changed", threadId: THREAD },
  ];
  const sent: unknown[] = [];
  const batch = createWsEventBatcher((event) => sent.push(JSON.parse(JSON.stringify(event))));
  batch.enqueue(delta(0, "a"));
  for (const event of events) {
    expect(matchesSubscribeFilter({ kind: "all" }, event)).toBe(true);
    expect(matchesSubscribeFilter({ kind: "workers", threadIds: [THREAD] }, event)).toBe(
      event.kind !== "folders.changed",
    );
    expect(matchesSubscribeFilter({ kind: "workers", threadIds: [] }, event)).toBe(false);
    batch.enqueue(event);
  }
  expect(sent).toEqual([delta(0, "a"), ...events]);
  batch.dispose();
});

it("streams only watched threads to a watching client and tells it everything else", () => {
  const watching = { kind: "watching" as const, threadIds: [THREAD] };
  const elsewhere = { kind: "watching" as const, threadIds: [ThreadId.make("thread-2")] };
  const streaming = [delta(0, "a"), activityEvent(activity("a-1", "Read"))];
  const everythingElse: ServerPushEvent[] = [
    turnUpserted("running"),
    turnUpserted(),
    threadUpserted("Renamed"),
    live(runningTool("a-1", "Reading")),
    { kind: "folders.changed" },
  ];

  for (const event of streaming) {
    expect(matchesSubscribeFilter(watching, event)).toBe(true);
    expect(matchesSubscribeFilter(elsewhere, event)).toBe(false);
  }
  for (const event of everythingElse) {
    expect(matchesSubscribeFilter(elsewhere, event)).toBe(true);
  }
});
