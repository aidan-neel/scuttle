import type { LiveActivity, ServerPushEvent, ThreadLive } from "@scuttle/contracts";
import type { ApprovalId } from "@scuttle/shared/ids";
import { createContext, use, useSyncExternalStore } from "react";
import { activityPresence } from "./livePresence.ts";

export const LIVE_TAPE_LIMIT = 80;

interface TapeEntryBase {
  readonly id: number;
  readonly at: number;
  readonly threadId: string;
  readonly phrase: string;
}

export type LiveTapeEntry =
  | (TapeEntryBase & { readonly kind: Exclude<LiveActivity["kind"], "blocked"> })
  | (TapeEntryBase & { readonly kind: "blocked"; readonly approvalId: ApprovalId });

export interface LiveState {
  readonly byThread: ReadonlyMap<string, ThreadLive>;
  readonly tape: ReadonlyArray<LiveTapeEntry>;
}

export interface LiveStore {
  readonly getState: () => LiveState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly seed: (lives: ReadonlyArray<ThreadLive>) => void;
  readonly applyEvents: (events: ReadonlyArray<ServerPushEvent>) => void;
  /** When the thread last showed any sign of life; read on clock ticks, so it never re-renders. */
  readonly lastEventAt: (threadId: string) => number | undefined;
}

const stampedThreadId = (event: ServerPushEvent): string | null => {
  switch (event.kind) {
    case "turn.delta":
    case "thread.compaction":
      return event.threadId;
    case "turn.activity":
      return event.activity.threadId;
    case "approval.updated":
      return event.approval.threadId;
    case "thread.live":
      return event.live.threadId;
    default:
      return null;
  }
};

const tapeKey = (activity: LiveActivity) => {
  if (activity.kind === "tool")
    return `tool:${activity.activityId}:${activity.note ?? activity.phrase}`;
  if (activity.kind === "blocked") return `blocked:${activity.approvalId}`;
  if (activity.kind === "compacting") return `compacting:${activity.stage}`;
  return activity.kind;
};

export const isOpenAsk = (
  entry: LiveTapeEntry,
  byThread: ReadonlyMap<string, ThreadLive>,
): boolean => {
  if (entry.kind !== "blocked") return false;
  const current = byThread.get(entry.threadId)?.activity;
  return current?.kind === "blocked" && current.approvalId === entry.approvalId;
};

export const createLiveStore = (now: () => number = Date.now): LiveStore => {
  let state: LiveState = { byThread: new Map(), tape: [] };
  let nextTapeId = 1;
  const lastEvent = new Map<string, number>();
  const listeners = new Set<() => void>();

  const commit = (next: LiveState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const tapeEntry = (live: ThreadLive, at: number): LiveTapeEntry => {
    const base = {
      id: nextTapeId++,
      at,
      threadId: live.threadId,
      phrase: activityPresence(live).phrase,
    };
    const { activity } = live;

    return activity.kind === "blocked"
      ? { ...base, kind: "blocked", approvalId: activity.approvalId }
      : { ...base, kind: activity.kind };
  };

  /** A (re)loaded snapshot records each thread's current step at the time it began, once. */
  const seed = (lives: ReadonlyArray<ThreadLive>) => {
    const at = now();
    const seeded = lives
      .filter((live) => {
        const known = state.byThread.get(live.threadId);
        return known === undefined || tapeKey(known.activity) !== tapeKey(live.activity);
      })
      .map((live) => tapeEntry(live, Math.min(at, Date.parse(live.activity.since))));
    for (const live of lives) lastEvent.set(live.threadId, at);
    const tape =
      seeded.length === 0
        ? state.tape
        : [...state.tape, ...seeded].toSorted((a, b) => a.at - b.at).slice(-LIVE_TAPE_LIMIT);
    commit({ byThread: new Map(lives.map((live) => [live.threadId, live])), tape });
  };

  const applyEvents = (events: ReadonlyArray<ServerPushEvent>) => {
    const at = now();
    let byThread: Map<string, ThreadLive> | null = null;
    const tape: Array<LiveTapeEntry> = [];
    for (const event of events) {
      const stamped = stampedThreadId(event);
      if (stamped !== null) lastEvent.set(stamped, at);
      if (event.kind === "thread.deleted") {
        lastEvent.delete(event.threadId);
        if (!(byThread ?? state.byThread).has(event.threadId)) continue;
        byThread ??= new Map(state.byThread);
        byThread.delete(event.threadId);
        continue;
      }
      if (event.kind !== "thread.live") continue;
      const live = event.live;
      byThread ??= new Map(state.byThread);
      const previous = byThread.get(live.threadId);
      byThread.set(live.threadId, live);
      if (previous === undefined || tapeKey(previous.activity) !== tapeKey(live.activity)) {
        tape.push(tapeEntry(live, at));
      }
    }
    if (byThread === null) return;
    const nextTape =
      tape.length === 0 ? state.tape : [...state.tape, ...tape].slice(-LIVE_TAPE_LIMIT);
    commit({ byThread, tape: nextTape });
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    seed,
    applyEvents,
    lastEventAt: (threadId) => lastEvent.get(threadId),
  };
};

export const liveStore = createLiveStore();

export const LiveStoreContext = createContext(liveStore);
export const useLiveStore = () => use(LiveStoreContext);

export function useThreadLive(threadId: string | undefined): ThreadLive | undefined {
  const store = useLiveStore();
  const read = () => (threadId === undefined ? undefined : store.getState().byThread.get(threadId));
  return useSyncExternalStore(store.subscribe, read, read);
}

export function useLiveState(): LiveState {
  const store = useLiveStore();
  return useSyncExternalStore(store.subscribe, store.getState);
}
