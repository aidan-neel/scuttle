import type { ServerPushEvent, ThreadDetail } from "@scuttle/contracts";

type DetailEvent = Exclude<ServerPushEvent, { readonly kind: "thread.upserted" }>;

const threadIdOf = (event: ServerPushEvent): string | null => {
  switch (event.kind) {
    case "turn.upserted":
      return event.turn.threadId;
    case "turn.activity":
      return event.activity.threadId;
    case "approval.updated":
      return event.approval.threadId;
    case "checkpoint.created":
      return event.checkpoint.threadId;
    case "viz.upserted":
      return event.visualization.threadId;
    case "thread.environmentHandoff":
      return event.handoff.threadId;
    case "turn.delta":
    case "queue.updated":
    case "thread.rewound":
      return event.threadId;
    default:
      return null;
  }
};

const isDetailEvent = (event: ServerPushEvent): event is DetailEvent => threadIdOf(event) !== null;

/** The snapshot already holds a later state than `event`, whose own update is still on its way. */
const isBehind = (event: DetailEvent, detail: ThreadDetail): boolean => {
  if (event.kind === "turn.upserted") {
    const turn = detail.turns.find((candidate) => candidate.id === event.turn.id);
    return event.turn.status === "running" && turn !== undefined && turn.status !== "running";
  }
  if (event.kind === "approval.updated") {
    const turn = detail.turns.find((candidate) => candidate.id === event.approval.turnId);
    const approval = turn?.approvals.find((candidate) => candidate.id === event.approval.id);
    return event.approval.status === "pending" && approval?.status === "resolved";
  }
  return false;
};

export interface DetailLoad {
  /** Ends the load and returns the events to apply on top of its snapshot, in order. */
  readonly finish: (detail: ThreadDetail) => ReadonlyArray<ServerPushEvent>;
  readonly abandon: () => void;
}

/**
 * Keeps the events that arrive while a thread's detail is being fetched. The server may have read
 * the snapshot before they happened, and the store has nowhere to put them until it lands, so
 * without a replay a question asked in that gap never shows.
 */
export const createDetailLoads = () => {
  const loads = new Set<DetailEvent[]>();

  const begin = (): DetailLoad => {
    const events: DetailEvent[] = [];
    loads.add(events);

    return {
      finish: (detail) => {
        loads.delete(events);
        return events.filter(
          (event) => threadIdOf(event) === detail.thread.id && !isBehind(event, detail),
        );
      },
      abandon: () => {
        loads.delete(events);
      },
    };
  };

  const record = (events: ReadonlyArray<ServerPushEvent>) => {
    if (loads.size === 0) return;
    const detailEvents = events.filter(isDetailEvent);
    for (const load of loads) load.push(...detailEvents);
  };

  return { begin, record };
};
