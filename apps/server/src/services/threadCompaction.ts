import type { Database } from "bun:sqlite";
import type { CompactThreadResult, Thread } from "@scuttle/contracts";
import { HANDOFF_SECTIONS, singleLine } from "./compactionSections.ts";
import { buildCompactionSummary } from "./compactionSummary.ts";
import { readThreadById, readTurnsForThread } from "./threadStore.ts";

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
