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

export const isBusy = (thread: Thread) =>
  thread.status.kind === "running" || thread.status.kind === "needs-input";

export const handoffQueue = (
  db: Database,
  threadId: ThreadId,
): ReadonlyArray<HandoffQueuedMessage> =>
  listQueuedTurnsByThread(db, threadId)
    .filter((item) => !isAutomatedOrigin(item.origin))
    .map(({ id, prompt, origin }) => ({ id, content: prompt, ...(origin ? { origin } : {}) }));

export const restoreHandoffQueue = (
  db: Database,
  threadId: ThreadId,
  queued: ReadonlyArray<HandoffQueuedMessage>,
) => {
  const existing = db.query("SELECT 1 FROM queued_turns WHERE id = ?");
  for (const message of queued) {
    if (existing.get(message.id)) continue;

    enqueueTurn(db, {
      id: message.id,
      threadId,
      prompt: message.content,
      origin: message.origin === "agent" ? "agent" : "user",
    });
  }
};
