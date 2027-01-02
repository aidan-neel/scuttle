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
  /** The threads in `byThread` waiting on an answer. Keeps its identity until one of them changes. */
  readonly blocked: ReadonlyMap<string, ThreadLive>;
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

export const isOpenAsk = (entry: LiveTapeEntry, byThread: LiveState["blocked"]): boolean => {
  if (entry.kind !== "blocked") return false;
  const current = byThread.get(entry.threadId)?.activity;
  return current?.kind === "blocked" && current.approvalId === entry.approvalId;
};

const blockedIn = (
  byThread: LiveState["byThread"],
  previous: LiveState["blocked"],
): LiveState["blocked"] => {
  const blocked = new Map([...byThread].filter(([, live]) => live.activity.kind === "blocked"));
  const unchanged =
    blocked.size === previous.size &&
    [...blocked].every(([threadId, live]) => previous.get(threadId) === live);
  return unchanged ? previous : blocked;
};

export const createLiveStore = (now: () => number = Date.now): LiveStore => {
  let state: LiveState = { byThread: new Map(), blocked: new Map(), tape: [] };
  let nextTapeId = 1;
  const lastEvent = new Map<string, number>();
  const settled = new Set<string>();
  const recordLive = (byThread: Map<string, ThreadLive>, live: ThreadLive, at: number) => {
    const id = live.threadId;
    settled.delete(id);
    byThread.set(id, live);
    if (live.activity.kind !== "settled") {
      lastEvent.set(id, at);
      return;
    }
    lastEvent.delete(id);
    settled.add(id);
    if (settled.size <= LIVE_TAPE_LIMIT) return;
    const oldest = settled.keys().next();
    if (!oldest.done) {
      settled.delete(oldest.value);
      byThread.delete(oldest.value);
    }
  };
  const listeners = new Set<() => void>();

  const commit = (next: Pick<LiveState, "byThread" | "tape">) => {
    state = { ...next, blocked: blockedIn(next.byThread, state.blocked) };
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
    lastEvent.clear();
    settled.clear();
    const byThread = new Map<string, ThreadLive>();
    for (const live of lives) recordLive(byThread, live, at);
    const tape =
      seeded.length === 0
        ? state.tape
        : [...state.tape, ...seeded].toSorted((a, b) => a.at - b.at).slice(-LIVE_TAPE_LIMIT);
    commit({ byThread, tape });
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
        settled.delete(event.threadId);
        if (!(byThread ?? state.byThread).has(event.threadId)) continue;
        byThread ??= new Map(state.byThread);
        byThread.delete(event.threadId);
        continue;
      }
      if (event.kind !== "thread.live") continue;
      const live = event.live;
      byThread ??= new Map(state.byThread);
      const previous = byThread.get(live.threadId);
      recordLive(byThread, live, at);
      if (previous === undefined || tapeKey(previous.activity) !== tapeKey(live.activity)) {
        tape.push(tapeEntry(live, at));
      }
    }
    if (lastEvent.size > 4096) {
      for (const id of lastEvent.keys()) {
        if (lastEvent.size <= 4096) break;
        if (!(byThread ?? state.byThread).has(id)) lastEvent.delete(id);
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

export function useLiveTape(): LiveState["tape"] {
  const store = useLiveStore();
  return useSyncExternalStore(store.subscribe, () => store.getState().tape);
}

export function useBlockedThreads(): LiveState["blocked"] {
  const store = useLiveStore();
  return useSyncExternalStore(store.subscribe, () => store.getState().blocked);
}
