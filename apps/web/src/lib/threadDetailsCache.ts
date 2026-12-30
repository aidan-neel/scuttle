import type { Thread, ThreadDetail } from "@scuttle/contracts";

const THREAD_DETAILS_CACHE_LIMIT = 12;
/** Threads kept ready to reopen once nobody has switched threads for a while. */
const IDLE_THREAD_DETAILS = 3;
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

/** Weighs a streamed update by what it added, without walking the whole thread again. */
export const carryThreadDetailWeight = (from: ThreadDetail, to: ThreadDetail, growth: number) => {
  weights.set(to, estimatedBytes(from) + growth);
};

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

interface ThreadDetailsSlice {
  readonly activeThreadId: string | null;
  readonly threads: ReadonlyArray<Thread>;
  readonly threadDetails: Readonly<Record<string, ThreadDetail>>;
}

export const withActiveThread = <S extends ThreadDetailsSlice>(
  state: S,
  activeThreadId: string | null,
): S => {
  if (state.activeThreadId === activeThreadId) return state;
  const { threadDetails } = state;
  const opened = activeThreadId === null ? undefined : threadDetails[activeThreadId];
  return {
    ...state,
    activeThreadId,
    threadDetails:
      activeThreadId !== null && opened !== undefined
        ? touchThreadDetail(threadDetails, activeThreadId, opened, activeThreadId)
        : trimThreadDetails(threadDetails, activeThreadId),
  };
};

/** Keeps the thread on screen, the last few used, and those whose question Home shows. */
export const withoutIdleThreadDetails = <S extends ThreadDetailsSlice>(state: S): S => {
  const entries = Object.entries(state.threadDetails);
  const waiting = new Set<string>(
    state.threads.filter((thread) => thread.status.kind === "needs-input").map(({ id }) => id),
  );
  const kept = entries.filter(
    ([id], index) =>
      id === state.activeThreadId ||
      index >= entries.length - IDLE_THREAD_DETAILS ||
      waiting.has(id),
  );
  return kept.length === entries.length
    ? state
    : { ...state, threadDetails: Object.fromEntries(kept) };
};
