import type { ScuttleApiClient } from "@scuttle/client-runtime";
import type { Thread } from "@scuttle/contracts";
import { settleThreadOptimistic, updateThreadOptimistic } from "./workspaceLoaders.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";
import type { WorkspaceActions } from "./workspaceTypes.ts";

type ThreadMutations = Pick<
  WorkspaceActions,
  "settleThread" | "organizeThread" | "updateThread" | "renameThread"
>;

export const createThreadActions = (
  getApi: () => ScuttleApiClient,
  deps: { readonly store: WorkspaceStore; readonly pushThread: (thread: Thread) => void },
): ThreadMutations => {
  const { store, pushThread } = deps;

  return {
    settleThread: (threadId, settled) =>
      settleThreadOptimistic({
        store,
        threadId,
        settled,
        pushThread,
        run: () => getApi().settleThread(threadId, { settled }),
      }),
    organizeThread: async (threadId, input) => {
      const thread = await getApi().organizeThread(threadId, input);
      pushThread(thread);
      return thread;
    },
    updateThread: (threadId, input) =>
      updateThreadOptimistic({
        store,
        threadId,
        input,
        pushThread,
        run: () => getApi().updateThread(threadId, input),
      }),
    renameThread: (threadId, title) =>
      updateThreadOptimistic({
        store,
        threadId,
        input: { title },
        pushThread,
        run: () => getApi().renameThread(threadId, { title }),
      }),
  };
};
