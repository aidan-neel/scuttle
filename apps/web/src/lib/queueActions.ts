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

  const insertAt = (
    queued: ReadonlyArray<QueuedTurn>,
    item: QueuedTurn,
    index: number,
  ): ReadonlyArray<QueuedTurn> => {
    const rest = queued.filter((candidate) => candidate.id !== item.id);
    const at = Math.max(0, Math.min(index, rest.length));
    return [...rest.slice(0, at), item, ...rest.slice(at)];
  };

  const withdraw = async <R>(
    threadId: string,
    queuedId: string,
    run: () => Promise<R>,
  ): Promise<{ readonly result: R; readonly index: number }> => {
    const before = store.getState().threadDetails[threadId]?.queuedTurns ?? [];
    const index = before.findIndex((item) => item.id === queuedId);
    const previous = index >= 0 ? before[index] : undefined;
    replace(threadId, (queued) => queued.filter((item) => item.id !== queuedId));
    const afterRemove = store.getState().threadDetails[threadId]?.queuedTurns;
    try {
      return { result: await run(), index };
    } catch (error) {
      const current = store.getState().threadDetails[threadId]?.queuedTurns;
      if (previous !== undefined && current === afterRemove) {
        replace(threadId, (queued) => insertAt(queued, previous, index));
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
    cancelQueuedTurn: async (threadId, queuedId) => {
      await withdraw(threadId, queuedId, () => getApi().cancelQueuedTurn(threadId, queuedId));
    },
    promoteQueuedTurn: async (threadId, queuedId) => {
      const { result, index } = await withdraw(threadId, queuedId, () =>
        getApi().promoteQueuedTurn(threadId, queuedId),
      );
      if (result.kind === "queued") {
        replace(threadId, (queued) => insertAt(queued, result.queuedTurn, index));
      } else {
        dispatchPush({ kind: "turn.upserted", turn: result.turn });
      }
      return result;
    },
  };
};
