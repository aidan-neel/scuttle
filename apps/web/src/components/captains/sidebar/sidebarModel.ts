import type { CaptainAvatar, Folder, Thread } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import type { UnifiedThreadRow } from "@/lib/fleetSelectors.ts";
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
  /** Open threads on other machines and in the cloud, newest first. */
  readonly remoteRows?: ReadonlyArray<UnifiedThreadRow>;
}

export interface ThreadItem {
  readonly thread: Thread;
  readonly needsYou: number;
  readonly working: boolean;
  readonly unread: boolean;
}

export interface RemoteItem {
  readonly row: UnifiedThreadRow;
  readonly needsYou: number;
  readonly working: boolean;
  readonly unread: boolean;
}

export interface CaptainItem {
  readonly threadId: ThreadId;
  readonly name: string;
  readonly avatar: CaptainAvatar;
  readonly status: string | null;
  readonly thread: Thread | undefined;
  readonly needsYou: number;
  readonly working: boolean;
  readonly crew: ReadonlyArray<CrewItem>;
  readonly activity?: string;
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
  readonly remote: ReadonlyArray<RemoteItem>;
}

export interface SidebarModel {
  readonly captains: ReadonlyArray<CaptainItem>;
  readonly pinned: ReadonlyArray<ThreadItem>;
  readonly pinnedRemote: ReadonlyArray<RemoteItem>;
  readonly folders: ReadonlyArray<FolderItem>;
  readonly groups: ReadonlyArray<ThreadGroup>;
  readonly settled: ReadonlyArray<ThreadItem>;
  readonly tags: ReadonlyArray<string>;
}

const isPinned = (thread: Thread) => thread.pinned === true || thread.pinnedAt !== undefined;
export const isPinnedRow = (row: UnifiedThreadRow) =>
  row.kind === "live" ? isPinned(row.thread) : row.thread.pinnedAt !== null;
const isOpen = (thread: Thread) =>
  thread.settledAt === undefined && thread.archivedAt === undefined;

/** A Captain's open Crew, oldest first so each keeps its place and mark. */
export const crewOf = (threads: ReadonlyArray<Thread>, captainId: string): ReadonlyArray<Thread> =>
  threads
    .filter((thread) => thread.captainThreadId === captainId && isOpen(thread))
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

/** Side chats and subagents live in their parent's right pane. */
const isPaneThread = ({ splitKind }: Thread) =>
  splitKind === "side_chat" || splitKind === "subagent";

/** Names a remote row, whose thread id can repeat across machines. */
export const remoteKey = ({ environment, kind, thread }: UnifiedThreadRow) =>
  `${kind}:${environment?.id ?? "local"}:${thread.id}`;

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

export const matchesFilters = (
  item: Omit<ThreadItem, "thread">,
  thread: Thread | undefined,
  filters: SidebarFilters,
) => matchesStatus(item, filters) && matchesTags(thread, filters);

const remoteItems = (input: SidebarInput, filters: SidebarFilters): RemoteItem[] => {
  const localIds = new Set<string>(input.threads.map(({ id }) => id));

  return (input.remoteRows ?? []).flatMap((row) => {
    const live = row.kind === "live" ? row.thread : undefined;
    if (live === undefined && localIds.has(row.thread.id)) return [];
    if (row.thread.archivedAt != null || (live !== undefined && isPaneThread(live))) return [];
    const item = {
      needsYou: live?.status.kind === "needs-input" ? 1 : 0,
      working: live?.status.kind === "running",
      unread: input.unreadThreadIds.has(row.thread.id),
    };
    return matchesFilters(item, live, filters) ? [{ row, ...item }] : [];
  });
};

export type ThreadEntry =
  | { readonly kind: "local"; readonly item: ThreadItem }
  | { readonly kind: "remote"; readonly item: RemoteItem };

/** Slots remote threads in by last change and keeps the local order. */
export const mergeRemote = (
  items: ReadonlyArray<ThreadItem>,
  remote: ReadonlyArray<RemoteItem>,
): ReadonlyArray<ThreadEntry> => {
  const waiting = [...remote];
  const entries: ThreadEntry[] = [];
  for (const item of items) {
    while (waiting[0] !== undefined && waiting[0].row.thread.updatedAt > item.thread.updatedAt) {
      entries.push({ kind: "remote", item: waiting[0] });
      waiting.shift();
    }
    entries.push({ kind: "local", item });
  }
  return [...entries, ...waiting.map((item) => ({ kind: "remote" as const, item }))];
};

/** The agents the Captain list already shows, by agent id or by their own thread. */
export const captainAgentKeys = (input: SidebarInput): ReadonlySet<string> =>
  new Set(
    captainFacets(input)
      .filter(({ threadId }) => !input.spawned.agentThreadIds.has(threadId))
      .flatMap(({ threadId, captain }) =>
        captain.legacyAgentId === null ? [threadId] : [threadId, captain.legacyAgentId],
      ),
  );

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

      const crew = allCrew.filter((item) => matchesFilters(item, item.thread, filters));
      const matches = matchesFilters({ needsYou, working, unread }, thread, filters);
      if (!matches && crew.length === 0) return [];
      return [
        {
          threadId,
          name: captain.name,
          avatar: captain.avatar,
          status: captain.status,
          thread,
          needsYou,
          working,
          crew,
          ...(captainSummary?.activity ? { activity: captainSummary.activity } : {}),
        },
      ];
    });
};

const byProject = (
  items: ReadonlyArray<ThreadItem>,
  remote: ReadonlyArray<RemoteItem>,
): ThreadGroup[] => {
  const groups = new Map<string, { label: string; items: ThreadItem[]; remote: RemoteItem[] }>();
  for (const item of items) {
    const { projectId, projectName } = item.thread;
    const group = groups.get(projectId);
    if (group) group.items.push(item);
    else groups.set(projectId, { label: projectName, items: [item], remote: [] });
  }
  for (const item of remote) {
    const { projectName } = item.row.thread;
    const group = [...groups.values()].find(({ label }) => label === projectName);
    if (group) group.remote.push(item);
    else groups.set(`remote:${projectName}`, { label: projectName, items: [], remote: [item] });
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
  const remote = remoteItems(input, filters);
  const remoteIds = new Set<string>(input.remoteRows?.map(({ thread }) => thread.id));
  const ownThreads = input.threads.filter(
    (thread) =>
      !isPaneThread(thread) &&
      (thread.remoteThreadId === undefined || !remoteIds.has(thread.remoteThreadId)) &&
      thread.archivedAt === undefined &&
      !captainIds.has(thread.id) &&
      (thread.captainThreadId === undefined || !captainIds.has(thread.captainThreadId)),
  );
  const shown = (thread: Thread) => {
    const item = threadItem(thread, input);
    return matchesFilters(item, thread, filters) ? [item] : [];
  };

  const open = ownThreads
    .filter((thread) => isOpenUserThread(thread, input.spawned))
    .flatMap(shown);
  const settled = input.threads
    .filter(
      (thread) =>
        thread.settledAt !== undefined &&
        !isPaneThread(thread) &&
        thread.archivedAt === undefined &&
        !captainIds.has(thread.id) &&
        !isAgentStarted(thread) &&
        !input.spawned.agentThreadIds.has(thread.id) &&
        !input.spawned.delegatedThreadIds.has(thread.id),
    )
    .flatMap(shown);

  const pinned = open.filter((item) => isPinned(item.thread));
  const unpinned = open.filter((item) => !isPinned(item.thread));
  const pinnedRemote = remote.filter(({ row }) => isPinnedRow(row));
  const looseRemote = remote.filter(({ row }) => !isPinnedRow(row));
  const folderIds = new Set<string>(
    groupBy === "none" ? [] : input.folders.map((folder) => folder.id),
  );
  const loose = unpinned.filter(
    ({ thread }) => thread.folderId === undefined || !folderIds.has(thread.folderId),
  );

  return {
    captains,
    pinned,
    pinnedRemote,
    folders: input.folders
      .filter((folder) => folderIds.has(folder.id))
      .toSorted((a, b) => a.sortOrder - b.sortOrder)
      .map((folder) => ({
        folder,
        items: unpinned.filter(({ thread }) => thread.folderId === folder.id),
      }))
      .filter(({ items }) => items.length > 0 || !isFiltering(filters)),
    groups:
      groupBy === "projects"
        ? byProject(loose, looseRemote)
        : [{ key: "all", label: null, items: loose, remote: looseRemote }],
    settled,
    tags: [...new Set(input.threads.flatMap((thread) => thread.tags ?? []))].toSorted(),
  };
};
