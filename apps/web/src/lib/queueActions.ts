import type { ScuttleApiClient } from "@scuttle/client-runtime";
import type { QueuedTurn, ServerPushEvent } from "@scuttle/contracts";
import { replaceThreadQueue } from "./workspaceLoaders.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";
import type { WorkspaceActions } from "./workspaceTypes.ts";

type QueueActions = Pick<
  WorkspaceActions,
  "editQueuedTurn" | "cancelQueuedTurn" | "promoteQueuedTurn"
>;

/**
 * Queued-turn edits, cancels, and sends apply at once. A failure puts back only the item it
 * touched, and only while that item is still the optimistic copy, so a newer queue push survives.
 */
export const createQueueActions = (
  getApi: () => ScuttleApiClient,
  store: WorkspaceStore,
  dispatchPush: (event: ServerPushEvent) => void,
): QueueActions => {
  const replace = (
    threadId: string,
    update: (queued: ReadonlyArray<QueuedTurn>) => ReadonlyArray<QueuedTurn>,
  ) => replaceThreadQueue(store, dispatchPush, threadId, update);
  const find = (threadId: string, queuedId: string) =>
    store.getState().threadDetails[threadId]?.queuedTurns?.find((item) => item.id === queuedId);

  const withdraw = async <R>(
    threadId: string,
    queuedId: string,
    run: () => Promise<R>,
  ): Promise<R> => {
    const previous = find(threadId, queuedId);
    replace(threadId, (queued) => queued.filter((item) => item.id !== queuedId));
    try {
      return await run();
    } catch (error) {
      if (previous !== undefined && find(threadId, queuedId) === undefined) {
        replace(threadId, (queued) => [...queued, previous]);
      }
      throw error;
    }
  };

  return {
    editQueuedTurn: async (threadId, queuedId, input) => {
      const previous = find(threadId, queuedId);
      const optimistic = previous === undefined ? undefined : { ...previous, ...input };
      if (optimistic !== undefined) {
        replace(threadId, (queued) =>
          queued.map((item) => (item.id === queuedId ? optimistic : item)),
        );
      }
      try {
        const updated = await getApi().editQueuedTurn(threadId, queuedId, input);
        replace(threadId, (queued) =>
          queued.map((item) => (item.id === updated.id ? updated : item)),
        );
        return updated;
      } catch (error) {
        if (previous !== undefined && find(threadId, queuedId) === optimistic) {
          replace(threadId, (queued) =>
            queued.map((item) => (item === optimistic ? previous : item)),
          );
        }
        throw error;
      }
    },
    cancelQueuedTurn: (threadId, queuedId) =>
      withdraw(threadId, queuedId, () => getApi().cancelQueuedTurn(threadId, queuedId)),
    promoteQueuedTurn: async (threadId, queuedId) => {
      const result = await withdraw(threadId, queuedId, () =>
        getApi().promoteQueuedTurn(threadId, queuedId),
      );
      if (result.kind === "queued") {
        replace(threadId, (queued) => [
          ...queued.filter((item) => item.id !== result.queuedTurn.id),
          result.queuedTurn,
        ]);
      } else {
        dispatchPush({ kind: "turn.upserted", turn: result.turn });
      }
      return result;
    },
  };
};
