import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AgentService } from "../AgentService.ts";
import * as EventBus from "../EventBus.ts";
import { finishedThreadOf } from "./devServerLifetime.ts";
import { DevServerService } from "./DevServerService.ts";

/** Brings saved servers back at startup, then stops each one when the last thread using it finishes. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    // Building the agent service cancels workers that can't resume, so restore must read after it.
    yield* AgentService;
    const devServers = yield* DevServerService;
    const eventBus = yield* EventBus.EventBus;

    yield* Effect.acquireRelease(
      Effect.sync(() =>
        eventBus.subscribe((event) => {
          const finished = finishedThreadOf(event);
          if (finished === null) return;
          Effect.runFork(
            devServers
              .release(finished)
              .pipe(
                Effect.catch((error) =>
                  Effect.logWarning(`Dev servers of ${finished.threadId} did not stop.`, error),
                ),
              ),
          );
        }),
      ),
      (unsubscribe) => Effect.sync(unsubscribe),
    );
    yield* devServers
      .restore()
      .pipe(Effect.catch((error) => Effect.logWarning("Saved dev servers did not start.", error)));
  }),
);
