import * as Schema from "effect/Schema";

const WorkspaceTabSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("agent"),
    agentId: Schema.NonEmptyString,
    label: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("thread"),
    threadId: Schema.NonEmptyString,
    label: Schema.optionalKey(Schema.String),
  }),
]);
export type WorkspaceTab = typeof WorkspaceTabSchema.Type;

const STORAGE_KEY = "scuttle.workspace-tabs.v1";
const MAX_TABS = 16;

export const tabKey = (tab: WorkspaceTab): string =>
  tab.kind === "agent" ? `agent:${tab.agentId}` : `thread:${tab.threadId}`;

export const tabPath = (tab: WorkspaceTab): string =>
  tab.kind === "agent"
    ? `/bots/${encodeURIComponent(tab.agentId)}`
    : `/threads/${encodeURIComponent(tab.threadId)}`;

export const tabFromPathname = (pathname: string): WorkspaceTab | null => {
  const agentMatch = /^\/(?:bots|agents)\/([^/]+)$/.exec(pathname);
  if (agentMatch?.[1]) {
    return { kind: "agent", agentId: decodeURIComponent(agentMatch[1]) };
  }
  const threadMatch = /^\/threads\/([^/]+)$/.exec(pathname);
  if (threadMatch?.[1]) {
    return { kind: "thread", threadId: decodeURIComponent(threadMatch[1]) };
  }
  return null;
};

export const showsWorkspaceTabBar = (pathname: string, openTabCount: number): boolean => {
  if (pathname === "/") return openTabCount > 0;
  const onTabRoute = pathname.startsWith("/threads/") || pathname.startsWith("/bots/");
  return onTabRoute && tabFromPathname(pathname) !== null;
};

export type TabBarSurface = "clear" | "solid";

export const tabBarSurface = (pathname: string): TabBarSurface =>
  pathname === "/" ? "clear" : "solid";

export const upsertOpenTab = (
  tabs: ReadonlyArray<WorkspaceTab>,
  tab: WorkspaceTab,
): ReadonlyArray<WorkspaceTab> => {
  const key = tabKey(tab);
  if (tabs.some((existing) => tabKey(existing) === key)) {
    return tabs;
  }
  const next = [...tabs, tab];
  return next.length <= MAX_TABS ? next : next.slice(next.length - MAX_TABS);
};

export const LAST_TAB_SHORTCUT_INDEX = 8;

export const shortcutTabIndex = (index: number, tabCount: number): number | null => {
  if (tabCount === 0) return null;
  if (index === LAST_TAB_SHORTCUT_INDEX) return tabCount - 1;

  return index < tabCount ? index : null;
};

export interface TabCloseResult {
  readonly tabs: ReadonlyArray<WorkspaceTab>;
  readonly nextActive: WorkspaceTab | null;
}

export const closeOpenTab = (
  tabs: ReadonlyArray<WorkspaceTab>,
  keyToClose: string,
  activeKey: string | null,
): TabCloseResult => {
  const idx = tabs.findIndex((tab) => tabKey(tab) === keyToClose);
  if (idx === -1) {
    return { tabs, nextActive: null };
  }
  const remaining = tabs.filter((_, i) => i !== idx);
  if (activeKey !== keyToClose) {
    return { tabs: remaining, nextActive: null };
  }
  const fallback = remaining[idx] ?? remaining[idx - 1] ?? null;
  return { tabs: remaining, nextActive: fallback };
};

const keepTabs = (
  tabs: ReadonlyArray<WorkspaceTab>,
  keep: (index: number) => boolean,
  anchor: WorkspaceTab,
  activeKey: string | null,
): TabCloseResult => {
  const remaining = tabs.filter((_, i) => keep(i));
  if (remaining.length === tabs.length) return { tabs, nextActive: null };
  const activeSurvives = remaining.some((tab) => tabKey(tab) === activeKey);
  return { tabs: remaining, nextActive: activeSurvives || activeKey === null ? null : anchor };
};

export const closeOtherTabs = (
  tabs: ReadonlyArray<WorkspaceTab>,
  keyToKeep: string,
  activeKey: string | null,
): TabCloseResult => {
  const idx = tabs.findIndex((tab) => tabKey(tab) === keyToKeep);
  const anchor = tabs[idx];
  if (anchor === undefined) return { tabs, nextActive: null };
  return keepTabs(tabs, (i) => i === idx, anchor, activeKey);
};

export const closeTabsToRight = (
  tabs: ReadonlyArray<WorkspaceTab>,
  anchorKey: string,
  activeKey: string | null,
): TabCloseResult => {
  const idx = tabs.findIndex((tab) => tabKey(tab) === anchorKey);
  const anchor = tabs[idx];
  if (anchor === undefined) return { tabs, nextActive: null };
  return keepTabs(tabs, (i) => i <= idx, anchor, activeKey);
};

export const pruneOpenTabs = (
  tabs: ReadonlyArray<WorkspaceTab>,
  validAgentIds: ReadonlySet<string>,
  validThreadIds: ReadonlySet<string>,
): ReadonlyArray<WorkspaceTab> => {
  const next = tabs.filter((tab) =>
    tab.kind === "agent" ? validAgentIds.has(tab.agentId) : validThreadIds.has(tab.threadId),
  );
  return next.length === tabs.length ? tabs : next;
};

export interface TabSource {
  readonly loading: boolean;
  readonly error: string | null;
  readonly agentIds: ReadonlySet<string>;
  readonly threadIds: ReadonlySet<string>;
}

// A tab is dropped only when a settled, non-empty list lacks it. Loading, failed, and empty lists
// are transient states a tab must survive, so they never prune.
export const pruneSettledTabs = (
  tabs: ReadonlyArray<WorkspaceTab>,
  source: TabSource,
): ReadonlyArray<WorkspaceTab> => {
  if (source.loading || source.error !== null) return tabs;
  if (source.agentIds.size === 0 && source.threadIds.size === 0) return tabs;
  return pruneOpenTabs(tabs, source.agentIds, source.threadIds);
};

// Close-to-the-right is offered from the tabs the strip draws, so stored entries it skips never count.
export const canCloseToRight = (renderedKeys: ReadonlyArray<string>, key: string): boolean => {
  const idx = renderedKeys.indexOf(key);
  return idx !== -1 && idx < renderedKeys.length - 1;
};

// An agent's primary thread is shown by its agent tab, never as a thread tab of its own.
export const threadTabIds = (
  threads: ReadonlyArray<{ readonly id: string }>,
  agents: ReadonlyArray<{ readonly primaryThreadId: string }>,
): ReadonlySet<string> => {
  const ids = new Set(threads.map((thread) => thread.id));
  for (const agent of agents) ids.delete(agent.primaryThreadId);
  return ids;
};

export const syncTabLabels = (
  tabs: ReadonlyArray<WorkspaceTab>,
  agentLabels: ReadonlyMap<string, string>,
  threadLabels: ReadonlyMap<string, string>,
): ReadonlyArray<WorkspaceTab> => {
  let changed = false;
  const next = tabs.map((tab) => {
    const label =
      tab.kind === "agent" ? agentLabels.get(tab.agentId) : threadLabels.get(tab.threadId);
    if (label === undefined || label === tab.label) return tab;
    changed = true;
    return { ...tab, label };
  });
  return changed ? next : tabs;
};

export interface StoredWorkspaceTabs {
  readonly tabs: ReadonlyArray<WorkspaceTab>;
  readonly lastActiveKey: string | null;
}

export const updateStoredTabs = (
  stored: StoredWorkspaceTabs,
  tabs: ReadonlyArray<WorkspaceTab>,
  activeKey: string | null = stored.lastActiveKey,
): StoredWorkspaceTabs => {
  const lastActiveKey = tabs.some((tab) => tabKey(tab) === activeKey) ? activeKey : null;

  return tabs === stored.tabs && lastActiveKey === stored.lastActiveKey
    ? stored
    : { tabs, lastActiveKey };
};

interface PromotedAgent {
  readonly id: string;
  readonly name: string;
  readonly primaryThreadId: string;
}

// A thread that became a Bot's home keeps its place in the strip as that Bot's tab.
export const convertPromotedThreadTabs = (
  stored: StoredWorkspaceTabs,
  agents: ReadonlyArray<PromotedAgent>,
): StoredWorkspaceTabs => {
  const byThread = new Map(agents.map((agent) => [agent.primaryThreadId, agent]));
  const seen = new Set<string>();
  const tabs: WorkspaceTab[] = [];
  let changed = false;
  for (const tab of stored.tabs) {
    const agent = tab.kind === "thread" ? byThread.get(tab.threadId) : undefined;
    const next: WorkspaceTab =
      agent === undefined ? tab : { kind: "agent", agentId: agent.id, label: agent.name };
    changed ||= next !== tab;
    if (seen.has(tabKey(next))) {
      changed = true;
      continue;
    }
    seen.add(tabKey(next));
    tabs.push(next);
  }
  if (!changed) return stored;
  const activeThreadId = stored.lastActiveKey?.startsWith("thread:")
    ? stored.lastActiveKey.slice("thread:".length)
    : undefined;
  const activeAgent = activeThreadId === undefined ? undefined : byThread.get(activeThreadId);

  return updateStoredTabs(
    stored,
    tabs,
    activeAgent === undefined ? stored.lastActiveKey : `agent:${activeAgent.id}`,
  );
};

const isWorkspaceTab = Schema.is(WorkspaceTabSchema);
const isStoredTabs = Schema.is(
  Schema.Struct({
    tabs: Schema.Array(Schema.Unknown),
    lastActiveKey: Schema.optional(Schema.Unknown),
  }),
);
const emptyTabs: StoredWorkspaceTabs = { tabs: [], lastActiveKey: null };

type TabStorage = Pick<Storage, "getItem" | "setItem">;

export const readStoredTabs = (storage?: TabStorage): StoredWorkspaceTabs => {
  try {
    const raw = (storage ?? globalThis.localStorage)?.getItem(STORAGE_KEY);
    if (!raw) return emptyTabs;

    const parsed: unknown = JSON.parse(raw);
    const stored = isStoredTabs(parsed) ? parsed : null;
    const items: ReadonlyArray<unknown> = stored?.tabs ?? (Array.isArray(parsed) ? parsed : []);
    const seen = new Set<string>();
    const tabs: WorkspaceTab[] = [];

    for (const item of items) {
      if (!isWorkspaceTab(item)) continue;
      const key = tabKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      tabs.push(item);
      if (tabs.length >= MAX_TABS) break;
    }

    const lastActiveKey = stored?.lastActiveKey;

    return updateStoredTabs(
      emptyTabs,
      tabs,
      typeof lastActiveKey === "string" ? lastActiveKey : null,
    );
  } catch {
    return emptyTabs;
  }
};

export const writeStoredTabs = (stored: StoredWorkspaceTabs, storage?: TabStorage): void => {
  try {
    (storage ?? globalThis.localStorage)?.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    return;
  }
};
