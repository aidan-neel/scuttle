import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";

/** Runs `onEnd` once for each turn that ends. Later updates to a finished turn, or one a newer turn replaced, don't count. */
export const onThreadTurnEnd = (
  eventBus: Pick<EventBus.EventBus["Service"], "subscribe">,
  onEnd: (threadId: ThreadId) => Effect.Effect<void>,
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const running = new Map<ThreadId, TurnId>();

      return eventBus.subscribe((event) => {
        if (event.kind === "thread.deleted") running.delete(event.threadId);
        if (event.kind !== "turn.upserted") return;

        const { id, threadId, status } = event.turn;
        if (status === "running") {
          running.set(threadId, id);
          return;
        }
        if (running.get(threadId) !== id) return;
        running.delete(threadId);
        Effect.runFork(onEnd(threadId));
      });
    }),
    (unsubscribe) => Effect.sync(unsubscribe),
  );
