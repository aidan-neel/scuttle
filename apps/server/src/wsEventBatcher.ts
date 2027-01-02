import type { ServerPushEvent, SubscribeFilter } from "@scuttle/contracts";

type TurnDelta = Extract<ServerPushEvent, { readonly kind: "turn.delta" }>;
type TurnActivity = Extract<ServerPushEvent, { readonly kind: "turn.activity" }>;
type ThreadLive = Extract<ServerPushEvent, { readonly kind: "thread.live" }>;
type TurnUpserted = Extract<ServerPushEvent, { readonly kind: "turn.upserted" }>;
type ThreadUpserted = Extract<ServerPushEvent, { readonly kind: "thread.upserted" }>;
type Coalescable = TurnDelta | TurnActivity | ThreadLive | TurnUpserted | ThreadUpserted;

const isTurnDelta = (event: ServerPushEvent): event is TurnDelta => event.kind === "turn.delta";
const isTurnActivity = (event: ServerPushEvent): event is TurnActivity =>
  event.kind === "turn.activity";
const isThreadLive = (event: ServerPushEvent): event is ThreadLive => event.kind === "thread.live";
const isThreadUpserted = (event: ServerPushEvent): event is ThreadUpserted =>
  event.kind === "thread.upserted";

// A turn's running snapshot is a mid-burst usage/status refresh; its settled snapshot must land
// immediately so a terminal turn never waits for the flush window.
const isRunningTurnUpserted = (event: ServerPushEvent): event is TurnUpserted =>
  event.kind === "turn.upserted" && event.turn.status === "running";

const isCoalescable = (event: ServerPushEvent): event is Coalescable =>
  isTurnDelta(event) ||
  isTurnActivity(event) ||
  isThreadLive(event) ||
  isThreadUpserted(event) ||
  isRunningTurnUpserted(event);

const deltaSlotKey = (event: TurnDelta): string =>
  `${event.threadId}\u0000${event.turnId}\u0000${event.channel}`;

const mergeDeltas = (previous: TurnDelta, next: TurnDelta): TurnDelta | null => {
  if (
    previous.threadId !== next.threadId ||
    previous.turnId !== next.turnId ||
    previous.channel !== next.channel
  ) {
    return null;
  }
  const start = previous.offset;
  const nextOffset = next.offset;
  if (typeof start !== "number" || typeof nextOffset !== "number") return null;
  if (start + previous.delta.length !== nextOffset) return null;
  return { ...previous, delta: `${previous.delta}${next.delta}` };
};

export interface WsEventBatcher {
  readonly enqueue: (event: ServerPushEvent) => void;
  readonly flush: () => void;
  readonly dispose: () => void;
}

const subscriptions = new WeakMap<SubscribeFilter, ReadonlySet<string>>();

export const subscriptionThreads = (filter: Exclude<SubscribeFilter, { kind: "all" }>) => {
  let ids = subscriptions.get(filter);
  if (!ids) {
    ids = new Set(filter.threadIds);
    subscriptions.set(filter, ids);
  }
  return ids;
};

const streamingThreadId = (event: ServerPushEvent): string | null => {
  if (isTurnDelta(event)) return event.threadId;
  return isTurnActivity(event) ? event.activity.threadId : null;
};

export const matchesSubscribeFilter = (
  filter: SubscribeFilter,
  event: ServerPushEvent,
): boolean => {
  if (filter.kind === "all") return true;
  const threadIds = subscriptionThreads(filter);
  if (filter.kind === "watching") {
    const streaming = streamingThreadId(event);
    return streaming === null || threadIds.has(streaming);
  }

  switch (event.kind) {
    case "thread.upserted":
      return threadIds.has(event.thread.id);
    case "drive.changed":
      return event.scope === "captain" && threadIds.has(event.scopeId);
    case "thread.asks.changed":
    case "thread.captain.changed":
    case "goals.changed":
    case "swarms.changed":
    case "subagents.changed":
    case "thread.deleted":
      return threadIds.has(event.threadId);
    case "thread.rewound":
      return threadIds.has(event.threadId);
    case "thread.live":
      return threadIds.has(event.live.threadId);
    case "turn.upserted":
      return threadIds.has(event.turn.threadId);
    case "turn.delta":
      return threadIds.has(event.threadId);
    case "turn.activity":
      return threadIds.has(event.activity.threadId);
    case "approval.updated":
      return threadIds.has(event.approval.threadId);
    case "agent.delegation.upserted":
      return (
        threadIds.has(event.delegation.childThreadId) ||
        threadIds.has(event.delegation.parentThreadId)
      );
    case "agent.delegation.question.upserted":
      return (
        threadIds.has(event.question.childThreadId) || threadIds.has(event.question.parentThreadId)
      );
    case "queue.updated":
      return threadIds.has(event.threadId);
    case "thread.environmentHandoff":
      return threadIds.has(event.handoff.threadId);
    case "checkpoint.created":
      return threadIds.has(event.checkpoint.threadId);
    default:
      return false;
  }
};

/**
 * Holds coalescable events in arrival order for one flush window. A later activity update for the
 * same id, a later live snapshot for the same thread, or a later running thread/turn snapshot
 * rewrites its queued slot, and a contiguous delta for one channel extends its slot, so a tool
 * burst interleaved with turn text still leaves only one frame per distinct piece of state.
 * Any other event flushes the queue first, which keeps ordering exact.
 */
export const createWsEventBatcher = (
  send: (event: ServerPushEvent) => void,
  flushDelayMs = 8,
): WsEventBatcher => {
  const queue: Array<Coalescable> = [];
  const activitySlots = new Map<string, number>();
  const deltaSlots = new Map<string, number>();
  const liveSlots = new Map<string, number>();
  const threadSlots = new Map<string, number>();
  const turnSlots = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearTimer = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };

  const clearQueue = () => {
    queue.length = 0;
    activitySlots.clear();
    deltaSlots.clear();
    liveSlots.clear();
    threadSlots.clear();
    turnSlots.clear();
  };

  const flush = () => {
    clearTimer();
    if (queue.length === 0) return;
    const events = queue.slice();
    clearQueue();
    for (const event of events) send(event);
  };

  const schedule = () => {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, flushDelayMs);
    timer.unref?.();
  };

  const enqueueDelta = (event: TurnDelta) => {
    const key = deltaSlotKey(event);
    const slot = deltaSlots.get(key);
    if (slot !== undefined) {
      const previous = queue[slot];
      if (previous !== undefined && isTurnDelta(previous)) {
        const merged = mergeDeltas(previous, event);
        if (merged !== null) {
          queue[slot] = merged;
          schedule();
          return;
        }
      }
    }
    deltaSlots.set(key, queue.length);
    queue.push(event);
    schedule();
  };

  const enqueueSlot = (event: Coalescable, key: string, slots: Map<string, number>) => {
    const slot = slots.get(key);
    if (slot !== undefined) {
      queue[slot] = event;
      schedule();
      return;
    }
    slots.set(key, queue.length);
    queue.push(event);
    schedule();
  };

  const enqueueActivity = (event: TurnActivity) =>
    enqueueSlot(event, event.activity.id, activitySlots);

  const enqueue = (event: ServerPushEvent) => {
    if (disposed) return;
    if (!isCoalescable(event)) {
      flush();
      send(event);
      return;
    }
    if (isTurnDelta(event)) enqueueDelta(event);
    else if (isTurnActivity(event)) enqueueActivity(event);
    else if (isThreadLive(event)) enqueueSlot(event, event.live.threadId, liveSlots);
    else if (isThreadUpserted(event)) enqueueSlot(event, event.thread.id, threadSlots);
    else enqueueSlot(event, event.turn.id, turnSlots);
  };

  return {
    enqueue,
    flush,
    dispose: () => {
      disposed = true;
      flush();
    },
  };
};
