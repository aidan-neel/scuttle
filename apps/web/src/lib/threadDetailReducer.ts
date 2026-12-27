import type {
  ModelSelection,
  QueuedTurn,
  RewindThreadResult,
  ServerPushEvent,
  Thread,
  ThreadAttachment,
  ThreadCheckpoint,
  ThreadDetail,
  ThreadTurn,
  ThreadVisualization,
} from "@scuttle/contracts";
import { TurnId } from "@scuttle/shared/ids";
import { upsertById } from "./collections.ts";

const OPTIMISTIC_TURN_PREFIX = "optimistic:";

export const isOptimisticTurnId = (turnId: string): boolean =>
  turnId.startsWith(OPTIMISTIC_TURN_PREFIX);

let optimisticCounter = 0;

export const createOptimisticTurn = (input: {
  readonly threadId: ThreadTurn["threadId"];
  readonly prompt: string;
  readonly modelSelection: ModelSelection;
  readonly attachments?: ReadonlyArray<ThreadAttachment> | undefined;
  readonly promptChips?: ThreadTurn["promptChips"] | undefined;
}): ThreadTurn => {
  optimisticCounter += 1;
  return {
    id: TurnId.make(`${OPTIMISTIC_TURN_PREFIX}${Date.now()}-${optimisticCounter}`),
    threadId: input.threadId,
    userMessage: input.prompt,
    ...(input.promptChips !== undefined && input.promptChips.length > 0
      ? { promptChips: input.promptChips }
      : {}),
    assistantMessage: "",
    thinkingText: "",
    status: "running",
    startedAt: new Date().toISOString(),
    modelSelection: input.modelSelection,
    activities: [],
    approvals: [],
    ...(input.attachments !== undefined && input.attachments.length > 0
      ? { attachments: [...input.attachments] }
      : {}),
  };
};

export const upsertTurnWithOptimisticCleanup = (
  turns: ReadonlyArray<ThreadTurn>,
  incoming: ThreadTurn,
): ReadonlyArray<ThreadTurn> => {
  if (isOptimisticTurnId(incoming.id)) {
    return upsertById(turns, incoming, false);
  }
  const optimisticIndex = turns.findIndex(
    (turn) => isOptimisticTurnId(turn.id) && turn.userMessage === incoming.userMessage,
  );
  if (optimisticIndex !== -1) {
    return turns.flatMap((turn, idx) => {
      if (idx === optimisticIndex) return [incoming];
      return turn.id === incoming.id ? [] : [turn];
    });
  }
  return upsertById(turns, incoming, false);
};

export const removeOptimisticTurn = (detail: ThreadDetail, turnId: string): ThreadDetail => {
  if (!detail.turns.some((turn) => turn.id === turnId)) return detail;
  return {
    ...detail,
    turns: detail.turns.filter((turn) => turn.id !== turnId),
  };
};

const THREAD_DETAILS_CACHE_LIMIT = 12;
const THREAD_DETAILS_BYTES = 32 * 1024 * 1024;
const weights = new WeakMap<object, number>();

function estimatedBytes(value: unknown): number {
  if (typeof value === "string") return value.length * 2;
  if (value === null || typeof value !== "object") return 8;
  const cached = weights.get(value);
  if (cached !== undefined) return cached;
  let size = 32;
  for (const item of Object.values(value)) size += 16 + estimatedBytes(item);
  weights.set(value, size);
  return size;
}

export const touchThreadDetail = (
  threadDetails: Readonly<Record<string, ThreadDetail>>,
  threadId: string,
  detail: ThreadDetail,
  activeThreadId: string | null,
): Readonly<Record<string, ThreadDetail>> => {
  const next: Record<string, ThreadDetail> = { ...threadDetails };
  delete next[threadId];
  next[threadId] = detail;
  return trimThreadDetails(next, activeThreadId);
};

export const activateThreadDetail = (
  details: Readonly<Record<string, ThreadDetail>>,
  id: string | null,
) => {
  if (id !== null && details[id] !== undefined)
    return touchThreadDetail(details, id, details[id], id);
  return trimThreadDetails(details, id);
};

const trimThreadDetails = (
  details: Readonly<Record<string, ThreadDetail>>,
  activeThreadId: string | null,
) => {
  const entries = Object.entries(details);
  let remaining = entries.length;
  let bytes = entries.reduce((total, [, entry]) => total + estimatedBytes(entry), 0);
  let trimmed: Record<string, ThreadDetail> | undefined;
  for (const [id, entry] of entries) {
    if (remaining <= THREAD_DETAILS_CACHE_LIMIT && bytes <= THREAD_DETAILS_BYTES) break;
    if (id === activeThreadId) continue;
    trimmed ??= { ...details };
    delete trimmed[id];
    remaining--;
    bytes -= estimatedBytes(entry);
  }
  return trimmed ?? details;
};

const mergeRunningTurns = (existing: ThreadDetail, incoming: ThreadDetail): ThreadDetail => {
  if (!incoming.turns.some((turn) => turn.status === "running")) return incoming;

  const prevById = new Map<string, ThreadTurn>();
  for (const turn of existing.turns) {
    prevById.set(turn.id, turn);
  }

  let merged = false;
  const turns = incoming.turns.map((turn): ThreadTurn => {
    if (turn.status !== "running") return turn;
    const prev = prevById.get(turn.id);
    if (prev === undefined) return turn;
    if (prev.status !== "running") {
      merged = true;
      return prev;
    }
    const keepAssistant =
      prev.assistantMessage.length > turn.assistantMessage.length &&
      prev.assistantMessage.startsWith(turn.assistantMessage);
    const keepThinking =
      prev.thinkingText.length > turn.thinkingText.length &&
      prev.thinkingText.startsWith(turn.thinkingText);
    if (!keepAssistant && !keepThinking) return turn;
    merged = true;
    return {
      ...turn,
      assistantMessage: keepAssistant ? prev.assistantMessage : turn.assistantMessage,
      thinkingText: keepThinking ? prev.thinkingText : turn.thinkingText,
    };
  });
  return merged ? { ...incoming, turns } : incoming;
};

const sameData = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => sameData(item, b[index]));
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) => Object.hasOwn(b, key) && sameData(Reflect.get(a, key), Reflect.get(b, key)),
  );
};

/** `next`, reusing every item of `previous` that has the same id and data, and `previous` itself if all match. */
const shareById = <T extends { readonly id: string }>(
  previous: ReadonlyArray<T>,
  next: ReadonlyArray<T>,
  share: (before: T, after: T) => T,
): ReadonlyArray<T> => {
  const byId = new Map(previous.map((item) => [item.id, item]));
  const shared = next.map((item) => {
    const before = byId.get(item.id);
    return before === undefined ? item : share(before, item);
  });
  const unchanged =
    shared.length === previous.length && shared.every((item, index) => item === previous[index]);
  return unchanged ? previous : shared;
};

const shareLeaf = <T>(before: T, after: T): T => (sameData(before, after) ? before : after);

const shareTurn = (before: ThreadTurn, after: ThreadTurn): ThreadTurn => {
  if (sameData(before, after)) return before;
  const activities = shareById(before.activities, after.activities, shareLeaf);
  const approvals = shareById(before.approvals, after.approvals, shareLeaf);
  if (activities === after.activities && approvals === after.approvals) return after;
  return { ...after, activities, approvals };
};

/**
 * Merges a fresh snapshot into the cached detail. Streamed text the snapshot has not caught up with
 * is kept, and every turn, activity, and approval whose data did not change keeps its object, so
 * reopening a thread re-renders and re-parses only what changed.
 */
export const mergeThreadDetailSnapshot = (
  existing: ThreadDetail | undefined,
  incoming: ThreadDetail,
): ThreadDetail => {
  if (existing === undefined) return incoming;
  const merged = mergeRunningTurns(existing, incoming);
  const turns = shareById(existing.turns, merged.turns, shareTurn);
  const thread = shareLeaf(existing.thread, merged.thread);
  const rest = { ...merged, thread, turns };
  return sameData(existing, rest) ? existing : rest;
};

/** A response can arrive after the socket has already delivered a newer copy of its thread. */
export const withNewestThread = (
  detail: ThreadDetail,
  threads: ReadonlyArray<Thread>,
): ThreadDetail => {
  const known = threads.find((thread) => thread.id === detail.thread.id);
  return known !== undefined && known.updatedAt > detail.thread.updatedAt
    ? { ...detail, thread: known }
    : detail;
};

export const applyChannelDelta = (
  current: string,
  delta: string,
  offset: number | undefined,
): string => {
  if (delta.length === 0) return current;
  if (offset === undefined) return current + delta;
  const endOffset = offset + delta.length;
  if (endOffset <= current.length) return current;
  if (offset <= current.length) {
    return current + delta.slice(current.length - offset);
  }
  return current + delta;
};

interface PendingChannelDelta {
  text: string;
  offset: number | undefined;
}

export interface PendingTurnDelta {
  assistant: PendingChannelDelta | null;
  thinking: PendingChannelDelta | null;
}

const mergePendingChannel = (
  existing: PendingChannelDelta | null,
  delta: string,
  offset: number | undefined,
): PendingChannelDelta | null | "flush" => {
  if (delta.length === 0) return existing;
  if (existing === null) return { text: delta, offset };
  if (existing.offset === undefined && offset === undefined) {
    existing.text += delta;
    return existing;
  }
  if (existing.offset !== undefined && offset !== undefined) {
    const existingEnd = existing.offset + existing.text.length;
    if (offset === existingEnd) {
      existing.text += delta;
      return existing;
    }
    if (offset >= existing.offset && offset <= existingEnd) {
      const sliceFrom = existingEnd - offset;
      if (sliceFrom < delta.length) {
        existing.text += delta.slice(sliceFrom);
      }
      return existing;
    }
  }
  return "flush";
};

export const queuePendingDelta = (
  pendingByThread: Map<string, Map<string, PendingTurnDelta>>,
  event: Extract<ServerPushEvent, { readonly kind: "turn.delta" }>,
): boolean => {
  let turnsMap = pendingByThread.get(event.threadId);
  if (turnsMap === undefined) {
    turnsMap = new Map<string, PendingTurnDelta>();
    pendingByThread.set(event.threadId, turnsMap);
  }
  let entry = turnsMap.get(event.turnId);
  if (entry === undefined) {
    entry = { assistant: null, thinking: null };
    turnsMap.set(event.turnId, entry);
  }
  const merged = mergePendingChannel(entry[event.channel], event.delta, event.offset);
  if (merged === "flush") return false;
  entry[event.channel] = merged;
  return true;
};

export const applyPendingTurnDeltas = (
  threadDetails: Readonly<Record<string, ThreadDetail>>,
  activeThreadId: string | null,
  pendingByThread: Map<string, Map<string, PendingTurnDelta>>,
): Readonly<Record<string, ThreadDetail>> => {
  if (pendingByThread.size === 0) return threadDetails;

  let nextThreadDetails = threadDetails;
  for (const [threadId, turnsMap] of pendingByThread) {
    const detail = nextThreadDetails[threadId];
    if (detail === undefined) continue;
    let turns: ThreadTurn[] | undefined;
    let growth = 0;
    let remaining = turnsMap.size;
    for (let index = detail.turns.length - 1; index >= 0 && remaining > 0; index--) {
      const turn = detail.turns[index];
      if (!turn) continue;
      const delta = turnsMap.get(turn.id);
      if (delta === undefined) continue;
      remaining--;
      const nextAssistant =
        delta.assistant !== null
          ? applyChannelDelta(turn.assistantMessage, delta.assistant.text, delta.assistant.offset)
          : turn.assistantMessage;
      const nextThinking =
        delta.thinking !== null
          ? applyChannelDelta(turn.thinkingText, delta.thinking.text, delta.thinking.offset)
          : turn.thinkingText;
      if (nextAssistant === turn.assistantMessage && nextThinking === turn.thinkingText) {
        continue;
      }
      turns ??= detail.turns.slice();
      growth +=
        2 *
        (nextAssistant.length -
          turn.assistantMessage.length +
          nextThinking.length -
          turn.thinkingText.length);
      turns[index] = { ...turn, assistantMessage: nextAssistant, thinkingText: nextThinking };
    }
    if (turns) {
      const updated = { ...detail, turns };
      weights.set(updated, estimatedBytes(detail) + growth);
      nextThreadDetails = touchThreadDetail(nextThreadDetails, threadId, updated, activeThreadId);
    }
  }
  pendingByThread.clear();
  return nextThreadDetails;
};

const byOrdinal = (a: ThreadCheckpoint, b: ThreadCheckpoint) => a.ordinal - b.ordinal;

export const activeQueuedTurns = (queued: ReadonlyArray<QueuedTurn>): ReadonlyArray<QueuedTurn> =>
  queued.filter((item) => item.status === "queued").toSorted((a, b) => a.position - b.position);

const upsertCheckpoint = (
  checkpoints: ReadonlyArray<ThreadCheckpoint>,
  next: ThreadCheckpoint,
): ReadonlyArray<ThreadCheckpoint> =>
  [...checkpoints.filter((cp) => cp.ordinal !== next.ordinal && cp.id !== next.id), next].toSorted(
    byOrdinal,
  );

export const rewindCutoffIndex = (
  turns: ReadonlyArray<ThreadTurn>,
  checkpoints: ReadonlyArray<ThreadCheckpoint>,
  ordinal: number,
): number => {
  if (ordinal === 0) return 0;
  const checkpoint = checkpoints.find((cp) => cp.ordinal === ordinal);
  const byTurn = checkpoint?.turnId ? turns.findIndex((turn) => turn.id === checkpoint.turnId) : -1;
  if (byTurn !== -1) return byTurn + 1;
  return Math.min(ordinal, turns.length);
};

const keepLinkedVisualizations = (
  visualizations: ReadonlyArray<ThreadVisualization> | undefined,
  turns: ReadonlyArray<ThreadTurn>,
): ReadonlyArray<ThreadVisualization> | undefined => {
  if (visualizations === undefined) return undefined;
  const kept = new Set(turns.map((turn) => turn.id));
  return visualizations.filter((viz) => viz.turnId === undefined || kept.has(viz.turnId));
};

export const applyRewindResult = (
  detail: ThreadDetail,
  result: RewindThreadResult,
): ThreadDetail => {
  const visualizations = keepLinkedVisualizations(detail.visualizations, result.turns);
  return {
    ...detail,
    thread: result.thread,
    turns: result.turns,
    checkpoints: result.checkpoints,
    ...(visualizations !== undefined ? { visualizations } : {}),
  };
};

export interface RewindPlan {
  readonly turn: ThreadTurn;
  readonly target: ThreadCheckpoint;
  readonly turnsRemoved: number;
}

export const rewindTargetFor = (
  turns: ReadonlyArray<ThreadTurn>,
  checkpoints: ReadonlyArray<ThreadCheckpoint>,
  index: number,
): ThreadCheckpoint | undefined => {
  const previous = index > 0 ? turns[index - 1] : undefined;
  return previous === undefined
    ? checkpoints.find((cp) => cp.ordinal === 0)
    : checkpoints.find((cp) => cp.turnId === previous.id);
};

export const planRewind = (
  turns: ReadonlyArray<ThreadTurn>,
  checkpoints: ReadonlyArray<ThreadCheckpoint>,
  turnId: string,
): RewindPlan | null => {
  const index = turns.findIndex((turn) => turn.id === turnId);
  const turn = turns[index];
  const target = turn === undefined ? undefined : rewindTargetFor(turns, checkpoints, index);
  if (turn === undefined || target === undefined) return null;

  return { turn, target, turnsRemoved: turns.length - index };
};

export const threadIdOfExtrasEvent = (event: ServerPushEvent): string | null => {
  switch (event.kind) {
    case "checkpoint.created":
      return event.checkpoint.threadId;
    case "viz.upserted":
      return event.visualization.threadId;
    case "thread.environmentHandoff":
      return event.handoff.threadId;
    case "queue.updated":
    case "thread.rewound":
      return event.threadId;
    default:
      return null;
  }
};

export const applyThreadExtrasEvent = (
  detail: ThreadDetail,
  event: ServerPushEvent,
): ThreadDetail => {
  switch (event.kind) {
    case "checkpoint.created":
      return {
        ...detail,
        checkpoints: upsertCheckpoint(detail.checkpoints ?? [], event.checkpoint),
      };
    case "queue.updated":
      return { ...detail, queuedTurns: activeQueuedTurns(event.queuedTurns) };
    case "viz.upserted":
      return {
        ...detail,
        visualizations: upsertById(detail.visualizations ?? [], event.visualization, false),
      };
    case "thread.environmentHandoff":
      return {
        ...detail,
        environmentHandoffs: upsertById(detail.environmentHandoffs ?? [], event.handoff, false),
      };
    case "thread.rewound": {
      const checkpoints = detail.checkpoints ?? [];
      const cutoff = rewindCutoffIndex(detail.turns, checkpoints, event.checkpointOrdinal);
      const turns = detail.turns.slice(0, cutoff);
      const visualizations = keepLinkedVisualizations(detail.visualizations, turns);
      return {
        ...detail,
        turns,
        checkpoints: checkpoints.filter((cp) => cp.ordinal <= event.checkpointOrdinal),
        ...(visualizations !== undefined ? { visualizations } : {}),
      };
    }
    default:
      return detail;
  }
};
