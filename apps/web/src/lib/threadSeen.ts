import type { Thread } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "scuttle.thread-seen.v1";
const WRITE_DELAY_MS = 1_000;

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

/**
 * Holds the newest value and writes it once `delayMs` after the first change, so a burst of
 * changes, such as a streaming thread, costs one write instead of one per change.
 */
export const createBatchedWriter = <T>(write: (value: T) => void, delayMs: number) => {
  let pending: { readonly value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (pending === null) return;
    const { value } = pending;
    pending = null;
    write(value);
  };

  return {
    queue: (value: T) => {
      pending = { value };
      timer ??= setTimeout(flush, delayMs);
    },
    flush,
  };
};

const markWriter = createBatchedWriter(writeStoredMarks, WRITE_DELAY_MS);
let flushesOnHide = false;

const queueStoredMarks = (next: SeenMarks) => {
  markWriter.queue(next);
  if (flushesOnHide || typeof window === "undefined") return;
  flushesOnHide = true;
  window.addEventListener("pagehide", markWriter.flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") markWriter.flush();
  });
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
  queueStoredMarks(next);
  for (const listener of listeners) listener();
};

export const useSeenMarks = (): SeenMarks => useSyncExternalStore(subscribe, currentMarks);
