import type { RouterHistory } from "@tanstack/react-router";
import {
  pruneOpenTabs,
  type StoredWorkspaceTabs,
  tabKey,
  tabPath,
  threadTabIds,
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

  return (stored: StoredWorkspaceTabs, workspace: RestoreWorkspace): void => {
    if (!pending) return;
    if (history.location !== initial) {
      pending = false;
      return;
    }
    if (workspace.loading || workspace.error !== null) return;
    pending = false;

    const tab = stored.tabs.find((tab) => tabKey(tab) === stored.lastActiveKey);
    if (tab === undefined) return;

    const { agents, threads } = workspace;
    const validTabs = pruneOpenTabs(
      [tab],
      new Set(agents.map((agent) => agent.id)),
      threadTabIds(threads, agents),
    );
    if (validTabs.length > 0) history.replace(tabPath(tab));
  };
};
