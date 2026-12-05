import type {
  ActivityItem,
  LiveActivity,
  PendingApproval,
  ServerPushEvent,
  Thread,
  ThreadLive,
  ThreadTurn,
} from "@scuttle/contracts";
import { approvalPhrase, liveToolPhrase } from "@scuttle/shared/livePhrase";

const withActivity = (live: ThreadLive, activity: LiveActivity): ThreadLive => ({
  ...live,
  activity,
});

const startLive = (
  threadId: Thread["id"],
  startedAt: string,
  roundStartedAt = startedAt,
): ThreadLive => ({
  threadId,
  turnStartedAt: startedAt,
  roundStartedAt,
  activity: { kind: "thinking", since: startedAt },
});

const thinkingAgain = (live: ThreadLive, since: string): ThreadLive =>
  live.activity.kind === "thinking" ? live : withActivity(live, { kind: "thinking", since });

const settle = (
  live: ThreadLive,
  outcome: "done" | "failed" | "stopped",
  since: string,
  workedMs?: number,
): ThreadLive => {
  const wakeUp = live.roundStartedAt !== live.turnStartedAt;
  const fromStart = Math.max(0, Date.parse(since) - Date.parse(live.roundStartedAt));
  return withActivity(live, {
    kind: "settled",
    since,
    outcome,
    workedMs: wakeUp ? fromStart : (workedMs ?? fromStart),
  });
};

const onThread = (prev: ThreadLive | undefined, thread: Thread, now: string) => {
  const status = thread.status;
  if (status.kind === "running") {
    return prev === undefined ? startLive(thread.id, status.startedAt) : prev;
  }
  if (status.kind === "needs-input" || prev === undefined || prev.activity.kind === "settled") {
    return prev;
  }
  return settle(prev, status.kind === "error" ? "failed" : "done", now);
};

const TURN_OUTCOME = {
  completed: "done",
  failed: "failed",
  interrupted: "stopped",
} as const;

/** A wake-up turn about finished workers continues the round the user's turn began. */
const startTurn = (prev: ThreadLive | undefined, turn: ThreadTurn) => {
  const current = prev?.turnStartedAt === turn.startedAt && prev.activity.kind !== "settled";
  if (current) return prev;
  const round = turn.origin === "system" ? prev?.roundStartedAt : undefined;
  return startLive(turn.threadId, turn.startedAt, round);
};

const onTurn = (prev: ThreadLive | undefined, turn: ThreadTurn, now: string) => {
  if (turn.status === "running") return startTurn(prev, turn);
  if (prev === undefined) return prev;
  if (prev.turnStartedAt !== turn.startedAt) return prev;
  const since = turn.completedAt ?? now;
  const outcome = TURN_OUTCOME[turn.status];
  const settled = prev.activity.kind === "settled" ? prev.activity : undefined;
  if (settled?.outcome === outcome && settled.since === since) return prev;
  return settle(prev, outcome, since, turn.durationMs);
};

const onActivity = (prev: ThreadLive | undefined, activity: ActivityItem, now: string) => {
  const live = prev ?? startLive(activity.threadId, activity.startedAt);
  const current = live.activity;
  if (current.kind === "settled" || current.kind === "blocked") return prev;
  if (activity.status !== "running") {
    const endedCurrentTool = current.kind === "tool" && current.activityId === activity.id;
    return endedCurrentTool ? thinkingAgain(live, activity.completedAt ?? now) : prev;
  }
  if (activity.kind === "thinking") {
    return current.kind === "tool" ? prev : thinkingAgain(live, activity.startedAt);
  }
  const { phrase, note } = liveToolPhrase({
    activityKind: activity.kind,
    activeLabel: activity.activeLabel,
    detail: activity.detail,
  });
  if (
    current.kind === "tool" &&
    current.activityId === activity.id &&
    current.phrase === phrase &&
    current.note === note
  ) {
    return prev;
  }
  return withActivity(live, {
    kind: "tool",
    since: activity.startedAt,
    activityId: activity.id,
    activityKind: activity.kind,
    phrase,
    ...(note === undefined ? {} : { note }),
  });
};

const onApproval = (prev: ThreadLive | undefined, approval: PendingApproval, now: string) => {
  if (approval.status === "pending") {
    const live = prev ?? startLive(approval.threadId, approval.createdAt);
    if (live.activity.kind === "blocked" && live.activity.approvalId === approval.id) return prev;
    return withActivity(live, {
      kind: "blocked",
      since: approval.createdAt,
      approvalId: approval.id,
      approvalKind: approval.kind,
      phrase: approvalPhrase(approval.kind, approval.title),
    });
  }
  const wasBlockedOnThis =
    prev?.activity.kind === "blocked" && prev.activity.approvalId === approval.id;
  return wasBlockedOnThis ? thinkingAgain(prev, now) : prev;
};

const onDelta = (prev: ThreadLive | undefined, channel: "assistant" | "thinking", now: string) => {
  if (prev === undefined || channel !== "assistant") return prev;
  return prev.activity.kind === "thinking"
    ? withActivity(prev, { kind: "writing", since: now })
    : prev;
};

export const liveThreadIdOf = (event: ServerPushEvent): string | null => {
  switch (event.kind) {
    case "thread.upserted":
      return event.thread.id;
    case "thread.deleted":
    case "turn.delta":
      return event.threadId;
    case "turn.upserted":
      return event.turn.threadId;
    case "turn.activity":
      return event.activity.threadId;
    case "approval.updated":
      return event.approval.threadId;
    default:
      return null;
  }
};

/** Derives one thread's next live state from a bus event; returns `prev` when nothing changed. */
export const nextLive = (
  prev: ThreadLive | undefined,
  event: ServerPushEvent,
  now: string,
): ThreadLive | undefined => {
  switch (event.kind) {
    case "thread.upserted":
      return onThread(prev, event.thread, now);
    case "thread.deleted":
      return undefined;
    case "turn.upserted":
      return onTurn(prev, event.turn, now);
    case "turn.activity":
      return onActivity(prev, event.activity, now);
    case "approval.updated":
      return onApproval(prev, event.approval, now);
    case "turn.delta":
      return onDelta(prev, event.channel, now);
    default:
      return prev;
  }
};
