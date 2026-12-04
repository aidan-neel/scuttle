import type { Thread } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "scuttle.thread-seen.v1";

const SeenMarks = Schema.Record(Schema.String, Schema.String);
export type SeenMarks = typeof SeenMarks.Type;

type SeenThread = Pick<Thread, "id" | "updatedAt" | "status">;

export const isThreadUnread = (
  thread: SeenThread,
  seen: SeenMarks,
  openThreadId: string | null,
): boolean => {
  const seenAt = seen[thread.id];
  if (seenAt === undefined || thread.id === openThreadId) return false;

  return thread.status.kind !== "running" && thread.updatedAt > seenAt;
};

export const advanceSeenMarks = (
  seen: SeenMarks,
  threads: ReadonlyArray<SeenThread>,
  openThreadId: string | null,
): SeenMarks => {
  // The list is empty until the workspace loads; pruning then would forget every mark.
  if (threads.length === 0) return seen;

  const next: Record<string, string> = {};
  let changed = Object.keys(seen).length !== threads.length;

  for (const thread of threads) {
    const previous = seen[thread.id];
    const mark = previous === undefined || thread.id === openThreadId ? thread.updatedAt : previous;
    if (mark !== previous) changed = true;
    next[thread.id] = mark;
  }

  return changed ? next : seen;
};

const decodeSeenMarks = Schema.decodeUnknownOption(SeenMarks);

export const parseSeenMarks = (raw: string | null): SeenMarks => {
  if (raw === null) return {};
  try {
    return Option.getOrElse(decodeSeenMarks(JSON.parse(raw)), () => ({}));
  } catch {
    return {};
  }
};

const readStoredMarks = (): SeenMarks => {
  try {
    return parseSeenMarks(localStorage.getItem(STORAGE_KEY));
  } catch {
    return {};
  }
};

const writeStoredMarks = (marks: SeenMarks) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(marks));
  } catch {
    return;
  }
};

let marks: SeenMarks | null = null;
const listeners = new Set<() => void>();

const currentMarks = (): SeenMarks => (marks ??= readStoredMarks());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const observeThreads = (threads: ReadonlyArray<SeenThread>, openThreadId: string | null) => {
  const next = advanceSeenMarks(currentMarks(), threads, openThreadId);
  if (next === marks) return;

  marks = next;
  writeStoredMarks(next);
  for (const listener of listeners) listener();
};

export const useSeenMarks = (): SeenMarks => useSyncExternalStore(subscribe, currentMarks);
