import type { CaptainAvatar, Folder, Thread } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { isAgentStarted, isOpenUserThread, type SpawnedThreadIds } from "@/lib/sidebarThreads.ts";
import type { CaptainListEntry } from "../api.ts";
import type { SidebarPrefs } from "./sidebarPrefs.ts";

export type StatusFilter = "needs-you" | "working" | "unread";

export interface SidebarFilters {
  readonly statuses: ReadonlyArray<StatusFilter>;
  readonly tags: ReadonlyArray<string>;
}

export const NO_FILTERS: SidebarFilters = { statuses: [], tags: [] };

export const isFiltering = (filters: SidebarFilters) =>
  filters.statuses.length > 0 || filters.tags.length > 0;

export interface SidebarInput {
  readonly threads: ReadonlyArray<Thread>;
  /** Undefined until the Captain list loads; thread facets stand in for it. */
  readonly captains: ReadonlyArray<CaptainListEntry> | undefined;
  readonly folders: ReadonlyArray<Folder>;
  readonly spawned: SpawnedThreadIds;
  readonly unreadThreadIds: ReadonlySet<string>;
  /** Open questions per thread. */
  readonly asksByThreadId: ReadonlyMap<string, number>;
  /** Everything waiting under a Captain, its Crew included. */
  readonly needsYouByCaptainId: Readonly<Record<string, number>>;
}

export interface ThreadItem {
  readonly thread: Thread;
  readonly needsYou: number;
  readonly working: boolean;
  readonly unread: boolean;
}

export interface CaptainItem {
  readonly threadId: ThreadId;
  readonly name: string;
  readonly avatar: CaptainAvatar;
  readonly thread: Thread | undefined;
  readonly needsYou: number;
  readonly working: boolean;
  readonly crew: ReadonlyArray<CrewItem>;
}

export interface CrewItem extends ThreadItem {
  /** Its place among all of the Captain's Crew, which fixes its mark. */
  readonly place: number;
}

export interface FolderItem {
  readonly folder: Folder;
  readonly items: ReadonlyArray<ThreadItem>;
}

export interface ThreadGroup {
  readonly key: string;
  readonly label: string | null;
  readonly items: ReadonlyArray<ThreadItem>;
}

export interface SidebarModel {
  readonly captains: ReadonlyArray<CaptainItem>;
  readonly pinned: ReadonlyArray<ThreadItem>;
  readonly folders: ReadonlyArray<FolderItem>;
  readonly groups: ReadonlyArray<ThreadGroup>;
  readonly settled: ReadonlyArray<ThreadItem>;
  readonly tags: ReadonlyArray<string>;
}

const isPinned = (thread: Thread) => thread.pinned === true || thread.pinnedAt !== undefined;
const isOpen = (thread: Thread) =>
  thread.settledAt === undefined && thread.archivedAt === undefined;

/** A Captain's open Crew, oldest first so each keeps its place and mark. */
export const crewOf = (threads: ReadonlyArray<Thread>, captainId: string): ReadonlyArray<Thread> =>
  threads
    .filter((thread) => thread.captainThreadId === captainId && isOpen(thread))
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

const threadItem = (thread: Thread, input: SidebarInput): ThreadItem => ({
  thread,
  needsYou: Math.max(
    input.asksByThreadId.get(thread.id) ?? 0,
    thread.status.kind === "needs-input" ? 1 : 0,
  ),
  working: thread.status.kind === "running",
  unread: input.unreadThreadIds.has(thread.id),
});

const matchesStatus = (item: Omit<ThreadItem, "thread">, filters: SidebarFilters) =>
  filters.statuses.length === 0 ||
  filters.statuses.some((status) => {
    switch (status) {
      case "needs-you":
        return item.needsYou > 0;
      case "working":
        return item.working;
      case "unread":
        return item.unread;
    }
  });

const matchesTags = (thread: Thread | undefined, filters: SidebarFilters) =>
  filters.tags.length === 0 || filters.tags.some((tag) => thread?.tags?.includes(tag) === true);

const captainFacets = (input: SidebarInput) =>
  input.captains ??
  input.threads.flatMap(({ id, captain, captainSummary }) =>
    captain === undefined ? [] : [{ threadId: id, captain, captainSummary }],
  );

const captainItems = (input: SidebarInput, filters: SidebarFilters): CaptainItem[] => {
  const threadsById = new Map(input.threads.map((thread) => [thread.id, thread]));

  return captainFacets(input)
    .toSorted((a, b) => Number(b.captain.pinned) - Number(a.captain.pinned))
    .flatMap(({ threadId, captain, captainSummary }) => {
      const thread = threadsById.get(threadId);
      const allCrew = crewOf(input.threads, threadId).map((member, place) => ({
        ...threadItem(member, input),
        place,
      }));
      const needsYou =
        input.needsYouByCaptainId[threadId] ??
        (captainSummary?.ownNeedsYouCount ?? 0) + (captainSummary?.crewNeedsYouCount ?? 0);
      const working =
        thread?.status.kind === "running" || (captainSummary?.workingCrewCount ?? 0) > 0;
      const unread = input.unreadThreadIds.has(threadId);

      const crew = allCrew.filter(
        (item) => matchesStatus(item, filters) && matchesTags(item.thread, filters),
      );
      const matches =
        matchesStatus({ needsYou, working, unread }, filters) && matchesTags(thread, filters);
      if (!matches && crew.length === 0) return [];
      return [
        { threadId, name: captain.name, avatar: captain.avatar, thread, needsYou, working, crew },
      ];
    });
};

const byProject = (items: ReadonlyArray<ThreadItem>): ThreadGroup[] => {
  const groups = new Map<string, { label: string; items: ThreadItem[] }>();
  for (const item of items) {
    const { projectId, projectName } = item.thread;
    const group = groups.get(projectId);
    if (group) group.items.push(item);
    else groups.set(projectId, { label: projectName, items: [item] });
  }
  return [...groups].map(([key, group]) => ({ key, ...group }));
};

export const buildSidebar = (
  input: SidebarInput,
  groupBy: SidebarPrefs["groupBy"],
  filters: SidebarFilters,
): SidebarModel => {
  const captains = captainItems(input, filters);
  const captainIds = new Set<string>(captainFacets(input).map(({ threadId }) => threadId));
  const ownThreads = input.threads.filter(
    (thread) =>
      thread.archivedAt === undefined &&
      !captainIds.has(thread.id) &&
      (thread.captainThreadId === undefined || !captainIds.has(thread.captainThreadId)),
  );
  const shown = (thread: Thread) => {
    const item = threadItem(thread, input);
    return matchesStatus(item, filters) && matchesTags(thread, filters) ? [item] : [];
  };

  const open = ownThreads
    .filter((thread) => isOpenUserThread(thread, input.spawned))
    .flatMap(shown);
  const settled = input.threads
    .filter(
      (thread) =>
        thread.settledAt !== undefined &&
        thread.archivedAt === undefined &&
        !captainIds.has(thread.id) &&
        !isAgentStarted(thread) &&
        !input.spawned.agentThreadIds.has(thread.id) &&
        !input.spawned.delegatedThreadIds.has(thread.id),
    )
    .flatMap(shown);

  const pinned = open.filter((item) => isPinned(item.thread));
  const unpinned = open.filter((item) => !isPinned(item.thread));
  const folderIds = new Set<string>(
    groupBy === "none" ? [] : input.folders.map((folder) => folder.id),
  );
  const loose = unpinned.filter(
    ({ thread }) => thread.folderId === undefined || !folderIds.has(thread.folderId),
  );

  return {
    captains,
    pinned,
    folders: input.folders
      .filter((folder) => folderIds.has(folder.id))
      .toSorted((a, b) => a.sortOrder - b.sortOrder)
      .map((folder) => ({
        folder,
        items: unpinned.filter(({ thread }) => thread.folderId === folder.id),
      }))
      .filter(({ items }) => items.length > 0 || !isFiltering(filters)),
    groups: groupBy === "projects" ? byProject(loose) : [{ key: "all", label: null, items: loose }],
    settled,
    tags: [...new Set(input.threads.flatMap((thread) => thread.tags ?? []))].toSorted(),
  };
};
