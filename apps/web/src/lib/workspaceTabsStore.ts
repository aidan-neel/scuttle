import { useSyncExternalStore } from "react";
import { readStoredTabs, type WorkspaceTab, writeStoredTabs } from "./workspaceTabs.ts";

let current: ReadonlyArray<WorkspaceTab> | null = null;
const listeners = new Set<() => void>();

const getOpenTabs = (): ReadonlyArray<WorkspaceTab> => {
  current ??= readStoredTabs();
  return current;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const updateOpenTabs = (
  update: (tabs: ReadonlyArray<WorkspaceTab>) => ReadonlyArray<WorkspaceTab>,
): void => {
  const prev = getOpenTabs();
  const next = update(prev);
  if (next === prev) return;
  current = next;
  writeStoredTabs(next);
  for (const listener of listeners) listener();
};

export const useOpenTabs = (): ReadonlyArray<WorkspaceTab> =>
  useSyncExternalStore(subscribe, getOpenTabs, getOpenTabs);

export const openThreadTabIds = (tabs: ReadonlyArray<WorkspaceTab>): ReadonlySet<string> =>
  new Set(tabs.flatMap((tab) => (tab.kind === "thread" ? [tab.threadId] : [])));
