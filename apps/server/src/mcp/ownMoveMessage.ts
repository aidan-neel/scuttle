import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { ThreadService } from "../services/ThreadService.ts";

/** Holds the one message each thread's own queued move carries, so a repeated call replaces it. */
export const makeOwnMoveMessages = (
  threads: Pick<ThreadService["Service"], "dispatchTurn" | "cancelQueuedTurn">,
) => {
  const queuedIds = new Map<ThreadId, string>();

  return Effect.fn("OwnMoveMessages.set")(function* (
    threadId: ThreadId,
    message: string | undefined,
  ) {
    const earlier = queuedIds.get(threadId);
    if (earlier !== undefined) {
      queuedIds.delete(threadId);
      // It may have started, or the user may have removed it from the queue.
      yield* Effect.ignore(threads.cancelQueuedTurn(threadId, earlier));
    }
    if (message === undefined) return;

    const sent = yield* threads.dispatchTurn(
      threadId,
      { prompt: message, mode: "queue" },
      { origin: "agent" },
    );
    if (sent.kind === "queued") queuedIds.set(threadId, sent.queuedTurn.id);
  });
};
