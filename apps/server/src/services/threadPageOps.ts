import type { Database } from "bun:sqlite";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { LiveActivityBuffer } from "./liveActivityBuffer.ts";
import type { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import { listAllThreads, listThreadsPage, readRecentTurnsForThread } from "./threadStore.ts";
import type { ThreadServiceError } from "./threadServiceTypes.ts";

export interface ThreadTurnWindow {
  readonly thread: Thread;
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly toolActivityCounts: ReadonlyMap<string, number>;
}

export const makeThreadPageOps = (input: {
  readonly db: Database;
  readonly liveTurnBuffer: LiveTurnBuffer;
  readonly liveActivityBuffer: LiveActivityBuffer;
  readonly requireThread: (threadId: ThreadId) => Effect.Effect<Thread, ThreadServiceError>;
}) => ({
  list: () => Effect.sync(() => listAllThreads(input.db)),
  listPage: (options: { readonly projectId?: string | undefined; readonly limit: number }) =>
    Effect.sync(() => listThreadsPage(input.db, options)),
  readTurnWindow: Effect.fn("ThreadService.readTurnWindow")(function* (
    threadId: ThreadId,
    options: { readonly turnLimit: number; readonly includeActivities: boolean },
  ) {
    const thread = yield* input.requireThread(threadId);
    input.liveActivityBuffer.flushThread(threadId);
    const window = readRecentTurnsForThread(
      input.db,
      thread,
      options.turnLimit,
      options.includeActivities,
    );
    return {
      thread,
      turns: window.turns.map((turn) => input.liveTurnBuffer.overlayTurn(turn)),
      toolActivityCounts: window.toolActivityCounts,
    };
  }),
});
