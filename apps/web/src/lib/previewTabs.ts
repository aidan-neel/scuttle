import type { WorkspaceTarget } from "@scuttle/client-runtime";
import type { PreviewTab } from "@scuttle/contracts";
import { useSyncExternalStore } from "react";
import { removePreviewTab, upsertPreviewTab } from "@/components/preview/previewModel.ts";
import { getPlatformApi, subscribePlatformEvents } from "./platformEvents.ts";
import { perWorkspace } from "./workspaceScope.ts";

type Tabs = ReadonlyArray<PreviewTab>;

const createPreviewTabs = (target: WorkspaceTarget) => {
  let tabs: Tabs = [];
  let stop: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const commit = (next: Tabs) => {
    if (next === tabs) return;
    tabs = next;
    for (const listener of listeners) listener();
  };

  const start = () => {
    let active = true;
    const closed = new Set<string>();
    const unsubscribe = subscribePlatformEvents((event) => {
      if (event.kind === "preview.updated") commit(upsertPreviewTab(tabs, event.tab));
      if (event.kind === "preview.closed") {
        closed.add(event.tabId);
        commit(removePreviewTab(tabs, event.tabId));
      }
    }, target);
    void (async () => {
      try {
        const loaded = await (await getPlatformApi(target)).listPreviewTabs();
        if (!active) return;
        commit(loaded.filter((tab) => !closed.has(tab.id)).reduce(upsertPreviewTab, tabs));
      } catch {
        // Live preview.updated events still fill the list.
      }
    })();
    return () => {
      active = false;
      unsubscribe();
      tabs = [];
    };
  };

  return {
    getTabs: () => tabs,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      stop ??= start();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stop?.();
        stop = null;
      };
    },
    forget: (tabId: string) => commit(removePreviewTab(tabs, tabId)),
  };
};

const previewTabsFor = perWorkspace(createPreviewTabs);

export const forgetPreviewTab = (target: WorkspaceTarget, tabId: string) =>
  previewTabsFor(target).forget(tabId);

/** Every browser page open on one machine, kept current by its events. */
export const usePreviewTabs = (target: WorkspaceTarget): Tabs => {
  const store = previewTabsFor(target);
  return useSyncExternalStore(store.subscribe, store.getTabs, store.getTabs);
};
