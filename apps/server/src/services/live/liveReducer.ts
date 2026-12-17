import type {
  ActivityItem,
  LiveActivity,
  PendingApproval,
  ServerPushEvent,
  Thread,
  ThreadCompactionEvent,
  ThreadLive,
  ThreadTurn,
} from "@scuttle/contracts";
import { approvalPhrase, liveToolPhrase } from "@scuttle/shared/livePhrase";
import { classifyApprovalChoice } from "../approvalOutcomes.ts";

type LiveTool = Extract<LiveActivity, { kind: "tool" }>;
type LiveBlocked = Extract<LiveActivity, { kind: "blocked" }>;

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
  if (
    status.kind === "needs-input" ||
    prev === undefined ||
    prev.activity.kind === "settled" ||
    prev.activity.kind === "compacting"
  ) {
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

const toolOf = (activity: ActivityItem): LiveTool => {
  const { phrase, note } = liveToolPhrase({
    activityKind: activity.kind,
    activeLabel: activity.activeLabel,
    detail: activity.detail,
  });
  return {
    kind: "tool",
    since: activity.startedAt,
    activityId: activity.id,
    activityKind: activity.kind,
    phrase,
    ...(note === undefined ? {} : { note }),
  };
};

const sameTool = (a: LiveTool, b: LiveTool) =>
  a.activityId === b.activityId && a.phrase === b.phrase && a.note === b.note;

const withoutPaused = (blocked: LiveBlocked): LiveBlocked => {
  const { paused: _, ...rest } = blocked;
  return rest;
};

const onActivityWhileBlocked = (live: ThreadLive, blocked: LiveBlocked, activity: ActivityItem) => {
  if (activity.status !== "running") {
    const endedPaused = blocked.paused?.activityId === activity.id;
    return endedPaused ? withActivity(live, withoutPaused(blocked)) : live;
  }
  if (activity.kind === "thinking") return live;
  const paused = toolOf(activity);
  if (blocked.paused !== undefined && sameTool(blocked.paused, paused)) return live;
  return withActivity(live, { ...blocked, paused });
};

/** The newest tool still running once the current one ends, so a parallel call's end can't hide it. */
const stillRunningTool = (running: ReadonlyArray<ActivityItem>, ended: ActivityItem) =>
  running.findLast((item) => item.id !== ended.id && item.kind !== "thinking");

const onActivity = (
  prev: ThreadLive | undefined,
  activity: ActivityItem,
  now: string,
  running: ReadonlyArray<ActivityItem>,
) => {
  const live = prev ?? startLive(activity.threadId, activity.startedAt);
  const current = live.activity;
  if (current.kind === "settled") return prev;
  if (current.kind === "blocked") {
    const next = onActivityWhileBlocked(live, current, activity);
    return next === live ? prev : next;
  }
  if (activity.status !== "running") {
    const endedCurrentTool = current.kind === "tool" && current.activityId === activity.id;
    if (!endedCurrentTool) return prev;
    const resumed = stillRunningTool(running, activity);
    return resumed === undefined
      ? thinkingAgain(live, activity.completedAt ?? now)
      : withActivity(live, toolOf(resumed));
  }
  if (activity.kind === "thinking") {
    return current.kind === "tool" ? prev : thinkingAgain(live, activity.startedAt);
  }
  const tool = toolOf(activity);
  if (current.kind === "tool" && sameTool(current, tool)) return prev;
  return withActivity(live, tool);
};

const pausedToolOf = (activity: LiveActivity): LiveTool | undefined => {
  if (activity.kind === "blocked") return activity.paused;
  if (activity.kind !== "tool") return undefined;
  const { output: _, ...tool } = activity;
  return tool;
};

/** Only a permission answered with a non-denying option lets the paused tool run. */
const resumesTool = (approval: PendingApproval) =>
  approval.kind === "permission" &&
  approval.dismissed !== true &&
  approval.selectedOptionId !== undefined &&
  classifyApprovalChoice(approval.selectedOptionId) !== "denied";

const onApproval = (prev: ThreadLive | undefined, approval: PendingApproval, now: string) => {
  if (approval.status === "pending") {
    const live = prev ?? startLive(approval.threadId, approval.createdAt);
    if (live.activity.kind === "blocked" && live.activity.approvalId === approval.id) return prev;
    const paused = pausedToolOf(live.activity);
    return withActivity(live, {
      kind: "blocked",
      since: approval.createdAt,
      approvalId: approval.id,
      approvalKind: approval.kind,
      phrase: approvalPhrase(approval.kind, approval.title),
      ...(paused === undefined ? {} : { paused }),
    });
  }
  if (prev?.activity.kind !== "blocked" || prev.activity.approvalId !== approval.id) return prev;
  const paused = prev.activity.paused;
  if (paused === undefined || !resumesTool(approval)) return thinkingAgain(prev, now);
  return withActivity(prev, { ...paused, since: now });
};

const onDelta = (prev: ThreadLive | undefined, channel: "assistant" | "thinking", now: string) => {
  if (prev === undefined || channel !== "assistant") return prev;
  return prev.activity.kind === "thinking"
    ? withActivity(prev, { kind: "writing", since: now })
    : prev;
};

const onCompaction = (
  prev: ThreadLive | undefined,
  event: ThreadCompactionEvent,
  now: string,
): ThreadLive | undefined => {
  if (event.state.kind === "finished") {
    if (prev?.activity.kind !== "compacting") return prev;
    return settle(prev, "done", now);
  }
  const { since, reason, stage } = event.state;
  if (
    prev?.activity.kind === "compacting" &&
    prev.activity.since === since &&
    prev.activity.reason === reason &&
    prev.activity.stage === stage
  ) {
    return prev;
  }
  const startedAt = prev?.activity.kind === "compacting" ? prev.turnStartedAt : since;
  return {
    threadId: event.threadId,
    turnStartedAt: startedAt,
    roundStartedAt: prev?.activity.kind === "compacting" ? prev.roundStartedAt : startedAt,
    activity: { kind: "compacting", since, reason, stage },
  };
};

export const liveThreadIdOf = (event: ServerPushEvent): string | null => {
  switch (event.kind) {
    case "thread.upserted":
      return event.thread.id;
    case "thread.deleted":
    case "thread.compaction":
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

/**
 * Derives one thread's next live state from a bus event; returns `prev` when nothing changed.
 * `running` lists the thread's activities still running in this turn, oldest first.
 */
export const nextLive = (
  prev: ThreadLive | undefined,
  event: ServerPushEvent,
  now: string,
  running: ReadonlyArray<ActivityItem> = [],
): ThreadLive | undefined => {
  switch (event.kind) {
    case "thread.upserted":
      return onThread(prev, event.thread, now);
    case "thread.deleted":
      return undefined;
    case "thread.compaction":
      return onCompaction(prev, event, now);
    case "turn.upserted":
      return onTurn(prev, event.turn, now);
    case "turn.activity":
      return onActivity(prev, event.activity, now, running);
    case "approval.updated":
      return onApproval(prev, event.approval, now);
    case "turn.delta":
      return onDelta(prev, event.channel, now);
    default:
      return prev;
  }
};
