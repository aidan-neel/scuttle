import type { Database } from "bun:sqlite";
import type { Thread } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { LiveActivityBuffer } from "./liveActivityBuffer.ts";
import type { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import { listAllThreads, listThreadsPage } from "./threadStore.ts";
import { listThreadsHistoryPage, readThreadTurnHistory } from "./threadHistoryQueries.ts";
import {
  ThreadServiceError,
  type ThreadListPageOptions,
  type ThreadTurnWindowResult,
} from "./threadServiceTypes.ts";

export type ThreadTurnWindow = ThreadTurnWindowResult;

export const makeThreadPageOps = (input: {
  readonly db: Database;
  readonly liveTurnBuffer: LiveTurnBuffer;
  readonly liveActivityBuffer: LiveActivityBuffer;
  readonly requireThread: (threadId: ThreadId) => Effect.Effect<Thread, ThreadServiceError>;
}) => ({
  list: () => Effect.sync(() => listAllThreads(input.db)),
  listPage: (options: { readonly projectId?: string | undefined; readonly limit: number }) =>
    Effect.sync(() => listThreadsPage(input.db, options)),
  listHistoryPage: (options: ThreadListPageOptions) =>
    Effect.sync(() => listThreadsHistoryPage(input.db, options)),
  readTurnWindow: Effect.fn("ThreadService.readTurnWindow")(function* (
    threadId: ThreadId,
    options: {
      readonly turnLimit: number;
      readonly includeActivities: boolean;
      readonly beforePosition?: number | undefined;
      readonly afterPosition?: number | undefined;
      readonly turnId?: string | undefined;
    },
  ) {
    const thread = yield* input.requireThread(threadId);
    input.liveActivityBuffer.flushThread(threadId);
    const window = yield* Effect.try({
      try: () => readThreadTurnHistory(input.db, thread, options),
      catch: (error) =>
        new ThreadServiceError({
          detail: error instanceof Error ? error.message : String(error),
        }),
    });
    return {
      thread,
      turns: window.turns.map((turn) => ({
        ...input.liveTurnBuffer.overlayTurn(turn),
        position: turn.position,
      })),
      toolActivityCounts: window.toolActivityCounts,
      totalTurns: window.totalTurns,
      hasMore: window.hasMore,
      earlierPosition: window.earlierPosition,
      nextPosition: window.nextPosition,
    };
  }),
});
