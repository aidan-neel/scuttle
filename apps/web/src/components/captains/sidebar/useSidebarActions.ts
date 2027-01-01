import type { Thread } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { useState } from "react";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { useCaptainMutation } from "../api.ts";
import type { SidebarActions } from "./sidebarContext.ts";

const isNonEmpty = (
  ids: ReadonlyArray<ThreadId>,
): ids is readonly [ThreadId, ...ReadonlyArray<ThreadId>] => ids.length > 0;

/** The sidebar's server calls. `failed` stays true until the next one starts. */
export function useSidebarActions(): { actions: SidebarActions; failed: boolean } {
  const mutate = useCaptainMutation();
  const { deleteThread, refreshWorkspace, settleThread } = useWorkspaceActions();
  const [failed, setFailed] = useState(false);

  const attempt = async (work: () => Promise<unknown>): Promise<boolean> => {
    setFailed(false);
    try {
      await work();
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };
  // The server sends no thread events for these, so the thread list is refetched.
  const changeList = (work: () => Promise<unknown>) =>
    attempt(async () => {
      await work();
      await refreshWorkspace().catch(() => undefined);
    });

  return {
    failed,
    actions: {
      changeThreads: async (threadIds, change) =>
        !isNonEmpty(threadIds) ||
        changeList(() => mutate((api) => api.applyBulkThreadAction({ ...change, threadIds }))),
      // The bulk delete only drops rows. This one also stops runs and cleans up worktrees.
      deleteThreads: (threadIds) =>
        attempt(async () => {
          const results = await Promise.allSettled(threadIds.map((id) => deleteThread(id)));
          const failure = results.find((result) => result.status === "rejected");
          if (failure !== undefined) throw failure.reason;
        }),
      reopenThread: (threadId) => attempt(() => settleThread(threadId, false)),
      archiveSettled: () => changeList(() => mutate((api) => api.archiveSettledWithoutOpenPrs())),
      promote: (thread: Thread) =>
        changeList(() => mutate((api) => api.promoteCaptain(thread.id, { name: thread.title }))),
      demote: (captainId) => changeList(() => mutate((api) => api.demoteCaptain(captainId))),
      createFolder: (name) => attempt(() => mutate((api) => api.createFolder({ name }))),
      renameFolder: (folderId, name) =>
        attempt(() => mutate((api) => api.updateFolder(folderId, { name }))),
      collapseFolder: (folderId, collapsed) =>
        attempt(() => mutate((api) => api.updateFolder(folderId, { collapsed }))),
      deleteFolder: (folderId) => changeList(() => mutate((api) => api.deleteFolder(folderId))),
    },
  };
}
