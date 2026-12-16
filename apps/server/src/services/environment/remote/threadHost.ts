import type { Database } from "bun:sqlite";
import type {
  HandoffExportResult,
  HandoffImportedResult,
  HandoffImportInput,
  HandoffQueuedMessage,
  Thread,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { hasActiveDelegations } from "../../agent/agentWorkStore.ts";
import { enqueueTurn, listQueuedTurnsByThread } from "../../threadQueueStore.ts";
import { isAutomatedOrigin } from "../../turnQueries.ts";

export class EnvironmentMoveError extends Schema.TaggedError<EnvironmentMoveError>()(
  "EnvironmentMoveError",
  {
    reason: Schema.Literals(["not-found", "conflict", "invalid", "unavailable"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export interface ThreadHost<E = EnvironmentMoveError> {
  readonly exportThread: (threadId: ThreadId) => Effect.Effect<HandoffExportResult, E>;
  readonly importThread: (input: HandoffImportInput) => Effect.Effect<HandoffImportedResult, E>;
  readonly completeImport: (
    threadId: ThreadId,
    queued: ReadonlyArray<HandoffQueuedMessage>,
  ) => Effect.Effect<void, E>;
  readonly abortImport: (threadId: ThreadId) => Effect.Effect<void, E>;
}

export const isBusy = (thread: Thread) =>
  thread.status.kind === "running" || thread.status.kind === "needs-input";

export const checkWorkers = (db: Database, threadId: ThreadId) =>
  hasActiveDelegations(db, threadId)
    ? Effect.fail(
        new EnvironmentMoveError({
          reason: "conflict",
          detail: "Wait for or cancel active workers before moving this thread.",
        }),
      )
    : Effect.void;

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
