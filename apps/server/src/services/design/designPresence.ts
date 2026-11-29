import type { DesignPresence } from "@scuttle/contracts";
import type { DesignArtboardId, DesignFileId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";

export type SetDesignPresenceInput = Omit<DesignPresence, "updatedAt">;

export interface DesignPresenceStore {
  readonly set: (presence: DesignPresence) => DesignPresence;
  readonly clearThread: (threadId: ThreadId) => boolean;
  readonly clearArtboards: (
    artboardIds: ReadonlyArray<DesignArtboardId>,
  ) => ReadonlyArray<ThreadId>;
  readonly clearFile: (fileId: DesignFileId) => ReadonlyArray<ThreadId>;
  readonly get: (threadId: ThreadId) => DesignPresence | null;
  readonly listAll: () => ReadonlyArray<DesignPresence>;
}

export const createDesignPresenceStore = (): DesignPresenceStore => {
  const byThread = new Map<ThreadId, DesignPresence>();

  const deleteWhere = (predicate: (entry: DesignPresence) => boolean): ReadonlyArray<ThreadId> => {
    const cleared: ThreadId[] = [];
    for (const [threadId, entry] of byThread) {
      if (predicate(entry)) {
        byThread.delete(threadId);
        cleared.push(threadId);
      }
    }
    return cleared;
  };

  return {
    set: (presence) => {
      byThread.set(presence.threadId, presence);
      return presence;
    },
    clearThread: (threadId) => byThread.delete(threadId),
    clearArtboards: (artboardIds) => {
      if (artboardIds.length === 0) return [];
      const set = new Set(artboardIds);
      return deleteWhere((entry) => set.has(entry.artboardId));
    },
    clearFile: (fileId) => deleteWhere((entry) => entry.fileId === fileId),
    get: (threadId) => byThread.get(threadId) ?? null,
    listAll: () => [...byThread.values()],
  };
};

export const makeDesignPresenceOps = (
  store: DesignPresenceStore,
  eventBus: EventBus.EventBus["Service"],
) => {
  const clearThreads = (threadIds: ReadonlyArray<ThreadId>) => {
    for (const threadId of threadIds) {
      eventBus.publishSync({ kind: "design.presence.cleared", threadId });
    }
  };

  const subscribeThreadCleanup = () =>
    Effect.acquireRelease(
      Effect.sync(() =>
        eventBus.subscribe((event) => {
          if (
            event.kind === "thread.upserted" &&
            (event.thread.status.kind === "idle" || event.thread.status.kind === "error") &&
            store.clearThread(event.thread.id)
          ) {
            eventBus.publishSync({ kind: "design.presence.cleared", threadId: event.thread.id });
          }
        }),
      ),
      (unsubscribe) => Effect.sync(unsubscribe),
    );

  return {
    clearThreads,
    subscribeThreadCleanup,
    ops: {
      setPresence: Effect.fn("DesignCanvasService.setPresence")(function* (
        input: SetDesignPresenceInput,
      ) {
        return yield* Effect.sync(() => {
          const presence: DesignPresence = { ...input, updatedAt: new Date().toISOString() };
          store.set(presence);
          eventBus.publishSync({ kind: "design.presence.updated", presence });
          return presence;
        });
      }),
      clearPresence: Effect.fn("DesignCanvasService.clearPresence")(function* (threadId: ThreadId) {
        return yield* Effect.sync(() => {
          const cleared = store.clearThread(threadId);
          if (cleared) eventBus.publishSync({ kind: "design.presence.cleared", threadId });
          return cleared;
        });
      }),
      getPresence: Effect.fn("DesignCanvasService.getPresence")(function* (threadId: ThreadId) {
        return yield* Effect.sync(() => store.get(threadId));
      }),
    },
  };
};
