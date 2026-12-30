import type { Database } from "bun:sqlite";
import type {
  ClearThreadResult,
  CompactThreadInput,
  CompactThreadResult,
  Thread,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "./EventBus.ts";
import { dropOpenQuestions } from "./openQuestions.ts";
import { HANDOFF_SECTIONS, singleLine } from "./compactionSections.ts";
import { buildCompactionSummary } from "./compactionSummary.ts";
import type { SessionRollovers } from "./sessionRollover.ts";
import { hasQueuedTurns } from "./threadQueueStore.ts";
import { ThreadServiceError } from "./threadServiceTypes.ts";
import {
  hasPendingEnvironmentMove,
  readThreadById,
  readThreadContextHash,
  readTurnsForThread,
} from "./threadStore.ts";

const preserveExistingSummary = (existingSummary: string, focus?: string): string => {
  const trimmedFocus = focus ? singleLine(focus, 400) : "";
  if (trimmedFocus.length === 0) return existingSummary;
  const focusLine = `Focus: ${trimmedFocus}`;
  if (existingSummary.includes(focusLine)) return existingSummary;
  const lines = existingSummary.split("\n");
  const focusIdx = lines.findIndex((line) => line.startsWith("Focus: "));
  if (focusIdx !== -1) {
    lines[focusIdx] = focusLine;
    return lines.join("\n");
  }
  const anchorIdx = lines.findIndex(
    (line) => line === `## ${HANDOFF_SECTIONS.goal}` || line.startsWith("Thread: "),
  );
  if (anchorIdx !== -1) {
    lines.splice(anchorIdx + 1, 0, focusLine);
    return lines.join("\n");
  }
  return `${focusLine}\n${existingSummary}`;
};

export const rolloverThreadSession = (input: {
  readonly db: Database;
  readonly thread: Thread;
  readonly focus?: string;
  readonly forceSummary?: boolean;
  /** A handoff written ahead of time, such as a model's summary, used instead of building one. */
  readonly summary?: string;
}): CompactThreadResult => {
  const { db, thread, focus, forceSummary = false } = input;
  const currentEpoch = thread.sessionEpoch ?? 0;
  const turns = readTurnsForThread(db, thread);
  const currentEpochTurns = turns.filter((t) => (t.sessionEpoch ?? 0) === currentEpoch);
  const existingSummary = thread.activeSummary?.trim() ?? "";

  let summary: string;
  if (input.summary !== undefined && input.summary.trim().length > 0) {
    summary = input.summary.trim();
  } else if (currentEpochTurns.length > 0) {
    summary = buildCompactionSummary({ db, thread, turns, ...(focus ? { focus } : {}) });
  } else if (existingSummary.length > 0) {
    summary = preserveExistingSummary(thread.activeSummary!, focus);
  } else if (forceSummary) {
    summary = buildCompactionSummary({ db, thread, turns, ...(focus ? { focus } : {}) });
  } else {
    summary = "";
  }

  const nextEpoch = currentEpoch + 1;
  const now = new Date().toISOString();

  const { changes } = db
    .prepare(
      `UPDATE threads
       SET session_epoch = ?,
           active_summary = ?,
           provider_session_id = NULL,
           last_context_hash = NULL,
           last_usage_json = NULL,
           updated_at = ?
       WHERE id = ? AND session_epoch = ?`,
    )
    .run(nextEpoch, summary.length > 0 ? summary : null, now, thread.id, currentEpoch);
  if (changes === 0) {
    const current = readThreadById(db, thread.id) ?? thread;
    return {
      thread: current,
      summary: current.activeSummary ?? "",
      sessionEpoch: current.sessionEpoch ?? 0,
    };
  }

  const updated = readThreadById(db, thread.id) ?? {
    ...thread,
    sessionEpoch: nextEpoch,
    ...(summary.length > 0 ? { activeSummary: summary } : {}),
    updatedAt: now,
  };

  return {
    thread: updated,
    summary,
    sessionEpoch: nextEpoch,
  };
};

export const maybeRolloverThreadSession = (input: {
  readonly db: Database;
  readonly thread: Thread;
  readonly shouldRollover: boolean;
}): { readonly thread: Thread; readonly rolledOver: boolean } => {
  if (!input.shouldRollover) return { thread: input.thread, rolledOver: false };
  const turns = readTurnsForThread(input.db, input.thread);
  const hasSessionWithTurns = turns.length > 0 || input.thread.providerSessionId !== undefined;
  if (!hasSessionWithTurns) return { thread: input.thread, rolledOver: false };
  const result = rolloverThreadSession({ db: input.db, thread: input.thread });
  return { thread: result.thread, rolledOver: true };
};

const hasContextToClear = (db: Database, thread: Thread, currentEpoch: number): boolean => {
  const hasTurnsInEpoch =
    db
      .query<{ readonly one: number }, [string, number]>(
        "SELECT 1 AS one FROM turns WHERE thread_id = ? AND session_epoch = ? LIMIT 1",
      )
      .get(thread.id, currentEpoch) !== null;

  return (
    hasTurnsInEpoch ||
    thread.providerSessionId !== undefined ||
    thread.activeSummary !== undefined ||
    thread.lastUsage !== undefined ||
    readThreadContextHash(db, thread.id) !== null
  );
};

export const clearThreadContext = (input: {
  readonly db: Database;
  readonly thread: Thread;
}): { readonly result: ClearThreadResult; readonly changed: boolean } => {
  const { db, thread } = input;
  const currentEpoch = thread.sessionEpoch ?? 0;
  if (!hasContextToClear(db, thread, currentEpoch)) {
    return { result: { thread, sessionEpoch: currentEpoch }, changed: false };
  }

  const nextEpoch = currentEpoch + 1;
  const now = new Date().toISOString();
  const { changes } = db
    .prepare(
      `UPDATE threads
       SET session_epoch = ?,
           active_summary = NULL,
           provider_session_id = NULL,
           last_context_hash = NULL,
           last_usage_json = NULL,
           updated_at = ?
       WHERE id = ? AND session_epoch = ?`,
    )
    .run(nextEpoch, now, thread.id, currentEpoch);
  if (changes === 0) {
    const current = readThreadById(db, thread.id) ?? thread;
    return { result: { thread: current, sessionEpoch: current.sessionEpoch ?? 0 }, changed: false };
  }

  const updated = readThreadById(db, thread.id) ?? {
    ...thread,
    sessionEpoch: nextEpoch,
    updatedAt: now,
  };

  return { result: { thread: updated, sessionEpoch: nextEpoch }, changed: true };
};

export const makeThreadContextOps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly rollovers: Pick<SessionRollovers, "inProgress" | "compact">;
  readonly requireThread: (threadId: ThreadId) => Effect.Effect<Thread, ThreadServiceError>;
  readonly drainQueue: (threadId: ThreadId) => Promise<unknown>;
}) => {
  const resumePendingWork = (threadId: ThreadId) => {
    // An empty drain would hold the turn boundary against an immediate follow-up.
    if (!hasQueuedTurns(deps.db, threadId) && !hasPendingEnvironmentMove(deps.db, threadId)) return;
    void deps.drainQueue(threadId).catch(() => undefined);
  };

  const clear = Effect.fn("ThreadService.clear")(function* (threadId: ThreadId) {
    if (deps.activeRuns.has(threadId)) {
      return yield* new ThreadServiceError({
        detail: "Stop the running turn before clearing this thread's context.",
      });
    }
    if (deps.rollovers.inProgress(threadId) !== undefined) {
      return yield* new ThreadServiceError({
        detail: "Wait for compaction to finish before clearing this thread's context.",
      });
    }

    const dropped = dropOpenQuestions(deps.db, deps.eventBus, threadId);
    const existing = yield* deps.requireThread(threadId);
    const { result, changed } = clearThreadContext({ db: deps.db, thread: existing });
    if (changed || dropped) {
      deps.eventBus.publishSync({ kind: "thread.upserted", thread: result.thread });
    }
    resumePendingWork(threadId);

    return result;
  });

  const compact = Effect.fn("ThreadService.compact")(function* (
    threadId: ThreadId,
    input?: CompactThreadInput,
  ) {
    if (deps.activeRuns.has(threadId)) {
      return yield* new ThreadServiceError({
        detail: "Stop the running turn before compacting this thread.",
      });
    }

    const existing = yield* deps.requireThread(threadId);
    const result = yield* Effect.tryPromise({
      try: () => deps.rollovers.compact(existing, input),
      catch: (error) =>
        new ThreadServiceError({ detail: error instanceof Error ? error.message : String(error) }),
    });
    resumePendingWork(threadId);

    return result;
  });

  return { clear, compact };
};
