import { readRouting } from "../../turnRouting.ts";
import type { Database } from "bun:sqlite";
import type {
  HandoffAbortInput,
  HandoffCompleteInput,
  HandoffExportInput,
  HandoffExportResult,
  HandoffImportedResult,
  HandoffImportInput,
  HandoffQueuedMessage,
  HandoffReleaseInput,
  HandoffReleaseResult,
  Thread,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { enqueueTurn, listQueuedTurnsByThread } from "../../threadQueueStore.ts";
import { isAutomatedOrigin } from "../../turnQueries.ts";

export class EnvironmentMoveError extends Schema.TaggedError<EnvironmentMoveError>()(
  "EnvironmentMoveError",
  {
    reason: Schema.Literals(["not-found", "conflict", "gone", "invalid", "unavailable"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

/** One machine's side of a move. The machine that drives it calls the source and the target. */
export interface ThreadHost<E = EnvironmentMoveError> {
  /** Writes the handoff summary and describes the lead. The lead stays where it is. */
  readonly exportThread: (
    threadId: ThreadId,
    input: HandoffExportInput,
  ) => Effect.Effect<HandoffExportResult, E>;
  /** Lets go of the lead. From here on it belongs to the target. */
  readonly releaseThread: (
    threadId: ThreadId,
    input: HandoffReleaseInput,
  ) => Effect.Effect<HandoffReleaseResult, E>;
  /** Saves the lead without starting it. */
  readonly importThread: (input: HandoffImportInput) => Effect.Effect<HandoffImportedResult, E>;
  /** Starts the saved lead. Safe to repeat. */
  readonly completeImport: (
    threadId: ThreadId,
    input: HandoffCompleteInput,
  ) => Effect.Effect<void, E>;
  /** Drops a lead that was saved but never started. */
  readonly abortImport: (threadId: ThreadId, input: HandoffAbortInput) => Effect.Effect<void, E>;
}

export const isBusy = (thread: Thread) => isThreadBusy(thread.status);

export const handoffQueue = (
  db: Database,
  threadId: ThreadId,
): ReadonlyArray<HandoffQueuedMessage> =>
  listQueuedTurnsByThread(db, threadId).flatMap(({ id, prompt, origin }) => {
    const routing = readRouting(db, "queued_turns", id);
    if ((isAutomatedOrigin(origin) && routing?.kind !== "continuation") || !prompt.trim())
      return [];
    return [
      { id, content: prompt, ...(origin ? { origin } : {}), ...(routing ? { routing } : {}) },
    ];
  });

/** Takes the queue off a lead that leaves. The rows stay, because attachments don't travel. */
export const shelveQueue = (db: Database, threadId: ThreadId): void => {
  const setStatus = db.query(
    "UPDATE queued_turns SET status = ? WHERE thread_id = ? AND status = ?",
  );
  setStatus.run("canceled", threadId, "moved");
  setStatus.run("moved", threadId, "queued");
};

/** Puts the whole queue back on a lead whose move away didn't happen. */
export const unshelveQueue = (db: Database, threadId: ThreadId): void => {
  db.query(
    "UPDATE queued_turns SET status = 'queued' WHERE thread_id = ? AND status = 'moved'",
  ).run(threadId);
};

/** Queues a shelved message again, behind what is queued now, with what it had here. */
const unshelve = (db: Database, threadId: ThreadId, { id, content }: HandoffQueuedMessage) =>
  db
    .query(
      `UPDATE queued_turns SET status = 'queued', prompt = ?1,
         prompt_chips_json = CASE WHEN prompt = ?1 THEN prompt_chips_json END,
         position = (SELECT COALESCE(MAX(position), -1) + 1 FROM queued_turns
                     WHERE thread_id = ?2 AND status = 'queued')
       WHERE id = ?3 AND thread_id = ?2 AND status = 'moved'`,
    )
    .run(content, threadId, id).changes > 0;

export const restoreHandoffQueue = (
  db: Database,
  threadId: ThreadId,
  queued: ReadonlyArray<HandoffQueuedMessage>,
) => {
  const existing = db.query("SELECT 1 FROM queued_turns WHERE id = ?");
  for (const message of queued) {
    if (unshelve(db, threadId, message) || existing.get(message.id)) continue;

    enqueueTurn(db, {
      id: message.id,
      threadId,
      prompt: message.content,
      origin:
        message.routing?.kind === "continuation"
          ? message.routing.origin
          : message.origin === "agent"
            ? "agent"
            : "user",
      ...(message.routing ? { routing: message.routing } : {}),
    });
  }
};
