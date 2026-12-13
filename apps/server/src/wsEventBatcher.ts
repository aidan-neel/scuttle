import type { ServerPushEvent } from "@scuttle/contracts";

type TurnDelta = Extract<ServerPushEvent, { readonly kind: "turn.delta" }>;
type TurnActivity = Extract<ServerPushEvent, { readonly kind: "turn.activity" }>;
type Coalescable = TurnDelta | TurnActivity;

const isTurnDelta = (event: ServerPushEvent): event is TurnDelta => event.kind === "turn.delta";
const isTurnActivity = (event: ServerPushEvent): event is TurnActivity =>
  event.kind === "turn.activity";

const isCoalescable = (event: ServerPushEvent): event is Coalescable =>
  isTurnDelta(event) || isTurnActivity(event);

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

const mergeActivities = (previous: TurnActivity, next: TurnActivity): TurnActivity | null =>
  previous.activity.id === next.activity.id ? next : null;

const merge = (previous: Coalescable, next: Coalescable): Coalescable | null => {
  if (isTurnDelta(previous) && isTurnDelta(next)) return mergeDeltas(previous, next);
  if (isTurnActivity(previous) && isTurnActivity(next)) return mergeActivities(previous, next);
  return null;
};

export interface WsEventBatcher {
  readonly enqueue: (event: ServerPushEvent) => void;
  readonly flush: () => void;
  readonly dispose: () => void;
}

export const createWsEventBatcher = (
  send: (event: ServerPushEvent) => void,
  flushDelayMs = 8,
): WsEventBatcher => {
  let pending: Coalescable | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearTimer = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };

  const flush = () => {
    clearTimer();
    if (pending === null) return;
    const event = pending;
    pending = null;
    send(event);
  };

  const schedule = () => {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, flushDelayMs);
    timer.unref?.();
  };

  const enqueue = (event: ServerPushEvent) => {
    if (disposed) return;
    if (!isCoalescable(event)) {
      flush();
      send(event);
      return;
    }
    if (pending !== null) {
      const coalesced = merge(pending, event);
      if (coalesced !== null) {
        pending = coalesced;
        return;
      }
      flush();
    }
    pending = event;
    schedule();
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
