import type { Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

export interface SpawnedThreadIds {
  readonly agentThreadIds: ReadonlySet<string>;
  readonly delegatedThreadIds: ReadonlySet<string>;
}

export const isOpenUserThread = (thread: Thread, spawned: SpawnedThreadIds): boolean =>
  thread.settledAt === undefined &&
  !spawned.agentThreadIds.has(thread.id) &&
  !spawned.delegatedThreadIds.has(thread.id);

export const selectSidebarThreads = (
  threads: ReadonlyArray<Thread>,
  spawned: SpawnedThreadIds,
  filterProjectId: ProjectId | null,
) => {
  const open = threads.filter((thread) => isOpenUserThread(thread, spawned));

  return {
    hasOpenThreads: open.length > 0,
    visible:
      filterProjectId === null
        ? open
        : open.filter((thread) => thread.projectId === filterProjectId),
  };
};
