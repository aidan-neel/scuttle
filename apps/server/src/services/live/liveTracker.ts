import {
  type ActivityItem,
  LIVE_OUTPUT_TAIL_LINES,
  type LiveOutput,
  type ServerPushEvent,
  type ThreadLive,
  type ThreadTurn,
} from "@scuttle/contracts";
import { cleanOutputLine } from "@scuttle/shared/livePhrase";
import { bumpResponseCacheMemoryVersion } from "../../responseCache.ts";
import { Transcript } from "../liveTurnBuffer.ts";
import { liveThreadIdOf, nextLive } from "./liveReducer.ts";

export const LIVE_OUTPUT_PUSH_MS = 1_000;

export type LiveOutputMode = "append" | "replace";

interface LiveBus {
  readonly publishSync: (event: ServerPushEvent) => void;
  readonly subscribe: (listener: (event: ServerPushEvent) => void) => () => void;
}

interface OutputBuffer {
  readonly activityId: string;
  lines: number;
  tail: Array<string>;
  partial: Transcript;
  lastOutputAt: string;
}

export interface LiveTracker {
  readonly snapshot: () => ReadonlyArray<ThreadLive>;
  readonly recordOutput: (
    threadId: string,
    activityId: string,
    text: string,
    mode: LiveOutputMode,
  ) => void;
  readonly dispose: () => void;
}

const pushTail = (tail: Array<string>, line: string) => {
  const cleaned = cleanOutputLine(line);
  if (cleaned.trim().length === 0) return;
  tail.push(cleaned);
  if (tail.length > LIVE_OUTPUT_TAIL_LINES) tail.shift();
};

const absorb = (buffer: OutputBuffer, text: string, mode: LiveOutputMode) => {
  if (mode === "replace") {
    buffer.lines = 0;
    buffer.tail = [];
    buffer.partial = new Transcript();
  }
  let start = 0;
  for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", start)) {
    buffer.partial.append(text.slice(start, end));
    pushTail(buffer.tail, buffer.partial.read());
    buffer.partial = new Transcript();
    buffer.lines += 1;
    start = end + 1;
  }
  buffer.partial.append(text.slice(start));
};

const outputOf = (buffer: OutputBuffer): LiveOutput => {
  const partial = cleanOutputLine(buffer.partial.read());
  const pending = partial.trim().length > 0;
  return {
    lines: buffer.lines + (pending ? 1 : 0),
    tail: (pending ? [...buffer.tail, partial] : buffer.tail).slice(-LIVE_OUTPUT_TAIL_LINES),
    lastOutputAt: buffer.lastOutputAt,
  };
};

/** A thread's running activities after `activity` changes, keeping only its turn's, oldest first. */
const withRunning = (running: ReadonlyArray<ActivityItem>, activity: ActivityItem) => {
  const sameTurn = running.filter((item) => item.turnId === activity.turnId);
  if (activity.status !== "running") return sameTurn.filter((item) => item.id !== activity.id);
  if (!sameTurn.some((item) => item.id === activity.id)) return [...sameTurn, activity];
  return sameTurn.map((item) => (item.id === activity.id ? activity : item));
};

/**
 * Keeps one derived `ThreadLive` per thread from events the server already publishes, and pushes
 * `thread.live` only when that state changes. Command output is coalesced to one push per second.
 */
export const makeLiveTracker = (input: {
  readonly eventBus: LiveBus;
  readonly now?: () => number;
  readonly outputPushMs?: number;
}): LiveTracker => {
  const now = input.now ?? Date.now;
  const outputPushMs = input.outputPushMs ?? LIVE_OUTPUT_PUSH_MS;
  const states = new Map<string, ThreadLive>();
  const outputs = new Map<string, OutputBuffer>();
  const lastOutputPush = new Map<string, number>();
  const pendingPush = new Map<string, ReturnType<typeof setTimeout>>();
  const beforeTurn = new Map<string, ThreadLive | undefined>();
  const hiddenTurn = new Map<string, string>();
  const runningActivities = new Map<string, ReadonlyArray<ActivityItem>>();

  const trackRunning = (event: ServerPushEvent, threadId: string) => {
    if (event.kind !== "turn.activity") return runningActivities.get(threadId) ?? [];
    const running = withRunning(runningActivities.get(threadId) ?? [], event.activity);
    runningActivities.set(threadId, running);
    return running;
  };

  const withOutput = (live: ThreadLive): ThreadLive => {
    const buffer = outputs.get(live.threadId);
    const activity = live.activity;
    if (buffer === undefined || activity.kind !== "tool") return live;
    if (activity.activityId !== buffer.activityId) return live;
    return { ...live, activity: { ...activity, output: outputOf(buffer) } };
  };

  const publish = (live: ThreadLive) =>
    input.eventBus.publishSync({ kind: "thread.live", live: withOutput(live) });

  const clearPending = (threadId: string) => {
    const timer = pendingPush.get(threadId);
    if (timer === undefined) return;
    clearTimeout(timer);
    pendingPush.delete(threadId);
  };

  const forget = (threadId: string) => {
    states.delete(threadId);
    beforeTurn.delete(threadId);
    hiddenTurn.delete(threadId);
    runningActivities.delete(threadId);
    outputs.delete(threadId);
    lastOutputPush.delete(threadId);
    clearPending(threadId);
  };

  /** A bot answering its worker is not news for the user, so its turn never shows as live. */
  const hide = (threadId: string, turn: ThreadTurn) => {
    hiddenTurn.set(threadId, turn.id);
    const current = states.get(threadId);
    if (current?.turnStartedAt !== turn.startedAt) return;
    const before = beforeTurn.get(threadId);
    outputs.delete(threadId);
    clearPending(threadId);
    if (before === undefined) return;
    states.set(threadId, before);
    publish(before);
  };

  const skipsHidden = (threadId: string, event: ServerPushEvent): boolean => {
    const turnId = hiddenTurn.get(threadId);
    if (turnId === undefined || event.kind === "thread.deleted") return false;
    if (event.kind !== "turn.upserted") return true;
    if (event.turn.id === turnId) {
      if (event.turn.status !== "running") hiddenTurn.delete(threadId);
      return true;
    }
    if (event.turn.status !== "running") return true;
    hiddenTurn.delete(threadId);
    return false;
  };

  const onEvent = (event: ServerPushEvent) => {
    if (event.kind === "thread.live") return;
    const threadId = liveThreadIdOf(event);
    if (threadId === null || skipsHidden(threadId, event)) return;
    if (
      event.kind === "turn.upserted" &&
      event.turn.origin === "bounce" &&
      event.turn.status === "running"
    ) {
      hide(threadId, event.turn);
      return;
    }
    const prev = states.get(threadId);
    const running = trackRunning(event, threadId);
    const next = nextLive(prev, event, new Date(now()).toISOString(), running);
    if (next === prev) return;
    if (next === undefined) {
      forget(threadId);
      return;
    }
    if (next.turnStartedAt !== prev?.turnStartedAt) beforeTurn.set(threadId, prev);
    states.set(threadId, next);
    const buffer = outputs.get(threadId);
    const sameTool =
      next.activity.kind === "tool" && next.activity.activityId === buffer?.activityId;
    if (buffer !== undefined && !sameTool) {
      outputs.delete(threadId);
      clearPending(threadId);
    }
    publish(next);
  };

  const pushOutput = (threadId: string) => {
    pendingPush.delete(threadId);
    const live = states.get(threadId);
    if (live === undefined) return;
    lastOutputPush.set(threadId, now());
    publish(live);
  };

  const recordOutput = (
    threadId: string,
    activityId: string,
    text: string,
    mode: LiveOutputMode,
  ) => {
    const live = states.get(threadId);
    if (live?.activity.kind !== "tool" || live.activity.activityId !== activityId) return;
    let buffer = outputs.get(threadId);
    if (buffer?.activityId !== activityId) {
      buffer = { activityId, lines: 0, tail: [], partial: new Transcript(), lastOutputAt: "" };
      outputs.set(threadId, buffer);
    }
    absorb(buffer, text, mode);
    buffer.lastOutputAt = new Date(now()).toISOString();
    bumpResponseCacheMemoryVersion();
    if (pendingPush.has(threadId)) return;
    const wait = (lastOutputPush.get(threadId) ?? -Infinity) + outputPushMs - now();
    if (wait <= 0) {
      pushOutput(threadId);
      return;
    }
    pendingPush.set(
      threadId,
      setTimeout(() => pushOutput(threadId), wait),
    );
  };

  const unsubscribe = input.eventBus.subscribe(onEvent);

  return {
    snapshot: () => [...states.values()].map(withOutput),
    recordOutput,
    dispose: () => {
      unsubscribe();
      for (const timer of pendingPush.values()) clearTimeout(timer);
      pendingPush.clear();
    },
  };
};
