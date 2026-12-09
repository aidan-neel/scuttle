import type { Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

export interface SpawnedThreadIds {
  readonly agentThreadIds: ReadonlySet<string>;
  readonly delegatedThreadIds: ReadonlySet<string>;
}

export const isOpenUserThread = (thread: Thread, spawned: SpawnedThreadIds) =>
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

interface DelegatedChild {
  readonly childThreadId: string;
}

export function collectDelegatedThreadIds(
  links: ReadonlyArray<DelegatedChild>,
  agentWork: Readonly<Record<string, { readonly delegations: ReadonlyArray<DelegatedChild> }>>,
  threadDelegations: Readonly<Record<string, ReadonlyArray<DelegatedChild>>>,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const link of links) ids.add(link.childThreadId);
  for (const work of Object.values(agentWork)) {
    for (const delegation of work.delegations) ids.add(delegation.childThreadId);
  }
  for (const list of Object.values(threadDelegations)) {
    for (const delegation of list) ids.add(delegation.childThreadId);
  }
  return ids;
}
