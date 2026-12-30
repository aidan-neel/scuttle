import type { Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

export interface SpawnedThreadIds {
  readonly agentThreadIds: ReadonlySet<string>;
  readonly delegatedThreadIds: ReadonlySet<string>;
}

/** Holds for good, while delegation lists load late and are purged with the agent that owned them. */
export const isAgentStarted = (thread: Thread) =>
  thread.worker !== undefined || thread.spawned === true;

export const isOpenUserThread = (thread: Thread, spawned: SpawnedThreadIds) =>
  thread.settledAt === undefined &&
  !isAgentStarted(thread) &&
  !spawned.agentThreadIds.has(thread.id) &&
  !spawned.delegatedThreadIds.has(thread.id);

export const selectSidebarThreads = (
  threads: ReadonlyArray<Thread>,
  spawned: SpawnedThreadIds,
  filterProjectId: ProjectId | null,
) =>
  threads.filter(
    (thread) =>
      isOpenUserThread(thread, spawned) &&
      (filterProjectId === null || thread.projectId === filterProjectId),
  );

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
