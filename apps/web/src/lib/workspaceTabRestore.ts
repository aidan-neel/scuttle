import type { RouterHistory } from "@tanstack/react-router";
import { isSettingsPath } from "./settingsReturn.ts";
import {
  pruneOpenTabs,
  type StoredWorkspaceTabs,
  tabFromPathname,
  tabKey,
  tabPath,
  threadTabIds,
  updateStoredTabs,
  upsertOpenTab,
  type WorkspaceTab,
} from "./workspaceTabs.ts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    newThread?: true;
  }
}

export const NEW_THREAD_LOCATION = { to: "/", state: { newThread: true } } as const;

interface RestoreWorkspace {
  readonly loading: boolean;
  readonly error: string | null;
  readonly agents: ReadonlyArray<{ readonly id: string; readonly primaryThreadId: string }>;
  readonly threads: ReadonlyArray<{ readonly id: string }>;
}

export const createWorkspaceTabRestore = (history: Pick<RouterHistory, "location" | "replace">) => {
  const initial = history.location;
  let pending = initial.href === "/" && initial.state.newThread !== true;
  const isPending = () => pending && history.location === initial;

  const restore = (stored: StoredWorkspaceTabs, workspace: RestoreWorkspace): void => {
    if (!pending) return;
    if (history.location !== initial) {
      pending = false;
      return;
    }
    if (workspace.loading || workspace.error !== null) return;
    pending = false;

    const saved = stored.tabs.find((tab) => tabKey(tab) === stored.lastActiveKey);
    if (saved === undefined) return;

    const { agents, threads } = workspace;
    const promoted =
      saved.kind === "thread"
        ? agents.find((agent) => agent.primaryThreadId === saved.threadId)
        : undefined;
    const tab: WorkspaceTab =
      promoted === undefined ? saved : { kind: "agent", agentId: promoted.id };
    const validTabs = pruneOpenTabs(
      [tab],
      new Set(agents.map((agent) => agent.id)),
      threadTabIds(threads, agents),
    );
    if (validTabs.length > 0) history.replace(tabPath(tab));
  };

  return { restore, isPending };
};

export const storedTabsForRoute = (
  stored: StoredWorkspaceTabs,
  pathname: string,
  restorePending: boolean,
): StoredWorkspaceTabs => {
  const tab = tabFromPathname(pathname);
  if (tab !== null) return updateStoredTabs(stored, upsertOpenTab(stored.tabs, tab), tabKey(tab));
  if (restorePending || isSettingsPath(pathname)) return stored;

  return updateStoredTabs(stored, stored.tabs, null);
};
