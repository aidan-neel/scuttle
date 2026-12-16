import { LOCAL, scopedKey } from "./workspaceScope.ts";
import type { ScuttleApiClient, WorkspaceTarget } from "@scuttle/client-runtime";
import type { Thread } from "@scuttle/contracts";
import { threadDraftKey } from "@/components/home/composerDrafts.ts";
import { discardComposerDrafts } from "@/components/home/composerImageDiscards.ts";
import { optimismFor } from "./optimisticStore.ts";
import {
  organizePatch,
  settleThreadOptimistic,
  updateThreadOptimistic,
  writeThreadOptimistic,
} from "./workspaceLoaders.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";
import type { WorkspaceActions } from "./workspaceTypes.ts";

type ThreadMutations = Pick<
  WorkspaceActions,
  | "settleThread"
  | "organizeThread"
  | "updateThread"
  | "renameThread"
  | "deleteThread"
  | "interruptTurn"
>;

/** Every thread mutation shows its result at once and rolls back only its own fields on failure. */
export const createThreadActions = (
  getApi: () => ScuttleApiClient,
  deps: { readonly store: WorkspaceStore; readonly pushThread: (thread: Thread) => void },
  target: WorkspaceTarget = LOCAL,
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
    organizeThread: (threadId, input) =>
      writeThreadOptimistic({
        store,
        threadId,
        patch: organizePatch(input),
        run: () => getApi().organizeThread(threadId, input),
      }),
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
    deleteThread: async (threadId, options) => {
      const current = store.getState().threads.find((thread) => thread.id === threadId);
      const request = () => getApi().deleteThread(threadId, options);
      await (current === undefined
        ? request()
        : optimismFor(store).threads.remove(current, request));
      discardComposerDrafts(
        [scopedKey(target, threadDraftKey(threadId))],
        getApi().deleteAttachment,
        undefined,
        target.kind === "local",
      );
    },
    interruptTurn: async (threadId) => {
      const thread = store.getState().threads.find((candidate) => candidate.id === threadId);
      if (thread?.status.kind !== "running") return getApi().interruptTurn(threadId);
      await writeThreadOptimistic({
        store,
        threadId,
        patch: { status: { kind: "idle" } },
        run: () =>
          getApi()
            .interruptTurn(threadId)
            .then(() => null),
        lane: "interrupt",
      });
    },
  };
};
