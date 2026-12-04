import { Plus as PlusIcon } from "@mynaui/icons-react";
import type { Agent, Thread } from "@scuttle/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { type RefObject, useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import { mapWorkerParents } from "@/components/agents/crewModel.ts";
import { resolveAgentActivityStatus } from "@/lib/agentStatus.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { createWorkspaceTabRestore } from "@/lib/workspaceTabRestore.ts";
import {
  closeOpenTab,
  closeOtherTabs,
  closeTabsToRight,
  readStoredTabs,
  shortcutTabIndex,
  showsWorkspaceTabBar,
  syncTabLabels,
  tabFromPathname,
  tabKey,
  tabPath,
  threadTabIds,
  pruneOpenTabs,
  updateStoredTabs,
  upsertOpenTab,
  type TabCloseResult,
  type WorkspaceTab,
  writeStoredTabs,
} from "@/lib/workspaceTabs.ts";
import { LiveBotIdenticon } from "./BotIdenticonLive.tsx";
import { ExpandSidebarButton } from "./SidebarContext.tsx";
import { useTabListScroll } from "./useTabListScroll.ts";
import { handleDesktopDragDoubleClick } from "./WindowControls.tsx";
import { useWorkspaceHeaderSlot } from "./WorkspaceHeaderContext.tsx";
import {
  ActiveTabIndicator,
  agentTabCue,
  tabClass,
  type TabMenuActions,
  TabStatus,
  ThreadTabLeading,
  threadTabCue,
  WorkspaceTabButton,
  WorkspaceTabEditor,
} from "./WorkspaceTabParts.tsx";

const cachedIndexById = <T extends { readonly id: string }>() => {
  const cache = new WeakMap<ReadonlyArray<T>, ReadonlyMap<string, T>>();
  return (items: ReadonlyArray<T>): ReadonlyMap<string, T> => {
    let map = cache.get(items);
    if (map === undefined) {
      map = new Map(items.map((item) => [item.id, item]));
      cache.set(items, map);
    }
    return map;
  };
};

const getAgentMap = cachedIndexById<Agent>();
const getThreadMap = cachedIndexById<Thread>();

export interface WorkspaceTabActions {
  readonly closeActiveTab: () => void;
  readonly cycleTab: (delta: 1 | -1) => void;
  readonly selectTab: (index: number) => void;
}

interface WorkspaceTabBarProps {
  readonly pathname: string;
  readonly onNewThread: () => void;
  readonly onVisibilityChange: (visible: boolean) => void;
  readonly tabActionsRef: RefObject<WorkspaceTabActions | null>;
}

export function WorkspaceTabBar({
  pathname,
  onNewThread,
  onVisibilityChange,
  tabActionsRef,
}: WorkspaceTabBarProps) {
  const navigate = useNavigate();
  const router = useRouter();
  const { setSlot } = useWorkspaceHeaderSlot();
  const loading = useWorkspaceSelector((s) => s.loading);
  const error = useWorkspaceSelector((s) => s.error);
  const agents = useWorkspaceSelector((s) => s.agents);
  const threads = useWorkspaceSelector((s) => s.threads);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const delegationLinks = useWorkspaceSelector((s) => s.delegationLinks);
  const { loadAgentDetail, loadThreadDetail, renameThread } = useWorkspaceActions();
  const [tabList, setTabList] = useState<HTMLDivElement | null>(null);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const software = isSoftwareRenderer();

  const activeTab = tabFromPathname(pathname);
  const activeKey = activeTab ? tabKey(activeTab) : null;
  useTabListScroll(tabList, activeKey);

  const [stored, setStored] = useState(() => {
    const stored = readStoredTabs();
    if (activeTab === null) return stored;

    return updateStoredTabs(stored, upsertOpenTab(stored.tabs, activeTab), activeKey);
  });
  const { tabs } = stored;
  const [restoreTab] = useState(() => createWorkspaceTabRestore(router.history));

  useEffect(() => {
    restoreTab(stored, { loading, error, agents, threads });
  }, [restoreTab, stored, loading, error, agents, threads]);

  useEffect(() => {
    if (activeTab === null) return;
    setStored((prev) => updateStoredTabs(prev, upsertOpenTab(prev.tabs, activeTab), activeKey));
  }, [activeKey]);

  useEffect(() => {
    if (loading || error !== null) return;
    const agentLabels = new Map(agents.map((agent) => [agent.id, agent.name]));
    const threadLabels = new Map(threads.map((thread) => [thread.id, thread.title]));
    const agentIds = new Set(agentLabels.keys());
    const threadIds = threadTabIds(threads, agents);

    setStored((prev) => {
      const pruned = pruneOpenTabs(prev.tabs, agentIds, threadIds);
      const labeled = syncTabLabels(pruned, agentLabels, threadLabels);

      return updateStoredTabs(prev, labeled);
    });
  }, [loading, error, agents, threads, activeKey]);

  useEffect(() => {
    writeStoredTabs(stored);
  }, [stored]);

  const visible = showsWorkspaceTabBar(pathname, tabs.length);

  const applyTabClose = (result: TabCloseResult) => {
    if (result.tabs === tabs) return;
    setStored(updateStoredTabs(stored, result.tabs));
    const isOpen = (list: ReadonlyArray<WorkspaceTab>) =>
      list.some((tab) => tabKey(tab) === activeKey);
    if (activeKey === null || !isOpen(tabs) || isOpen(result.tabs)) return;
    void navigate({ to: result.nextActive ? tabPath(result.nextActive) : "/" });
  };

  const handleCloseTab = (keyToClose: string) =>
    applyTabClose(closeOpenTab(tabs, keyToClose, activeKey));

  const finishRename = (threadId: Thread["id"], title: string | null) => {
    setRenamingKey(null);
    if (title !== null) void renameThread(threadId, title);
  };

  const tabMenu = (key: string, index: number, renamable: boolean): TabMenuActions => ({
    rename: renamable ? () => setRenamingKey(key) : null,
    close: () => handleCloseTab(key),
    closeOthers: tabs.length > 1 ? () => applyTabClose(closeOtherTabs(tabs, key, activeKey)) : null,
    closeToRight:
      index < tabs.length - 1 ? () => applyTabClose(closeTabsToRight(tabs, key, activeKey)) : null,
  });

  useEffect(() => {
    tabActionsRef.current = {
      closeActiveTab: () => {
        if (activeKey !== null) handleCloseTab(activeKey);
      },
      cycleTab: (delta) => {
        if (tabs.length === 0) return;
        const idx = activeKey === null ? -1 : tabs.findIndex((tab) => tabKey(tab) === activeKey);
        const nextIdx =
          idx === -1
            ? delta > 0
              ? 0
              : tabs.length - 1
            : (idx + delta + tabs.length) % tabs.length;
        const target = tabs[nextIdx];
        if (target !== undefined) void navigate({ to: tabPath(target) });
      },
      selectTab: (index) => {
        const tabIndex = shortcutTabIndex(index, tabs.length);
        if (tabIndex === null) return;

        const target = tabs[tabIndex];
        if (target !== undefined) void navigate({ to: tabPath(target) });
      },
    };
    return () => {
      tabActionsRef.current = null;
    };
  });

  useEffect(() => {
    onVisibilityChange(visible);
  }, [visible, onVisibilityChange]);

  if (!visible) return null;

  const agentMap = getAgentMap(agents);
  const threadMap = getThreadMap(threads);

  const workerParents = mapWorkerParents(agents, delegationLinks, agentWork);

  return (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      className="desktop-drag @container/header flex h-11 shrink-0 items-center gap-1.5 pr-[calc(0.75rem+var(--desktop-controls-inset))] pl-2.5"
    >
      <ExpandSidebarButton className="-mr-1.5 shrink-0" contentClassName="pr-1.5" divider />
      <div
        ref={setTabList}
        role="tablist"
        aria-label="Open sessions"
        className="scrollbar-none relative -mx-0.5 flex min-w-0 items-center gap-1.5 overflow-x-auto px-0.5 py-1 [--fade-end:0px] [--fade-start:0px] mask-[linear-gradient(to_right,transparent,black_var(--fade-start),black_calc(100%-var(--fade-end)),transparent)] data-overflow-end:[--fade-end:1.5rem] data-overflow-start:[--fade-start:1.5rem]"
      >
        <ActiveTabIndicator
          list={tabList}
          activeKey={activeKey}
          layoutKey={tabs}
          software={software}
        />
        {tabs.map((tab, index) => {
          const key = tabKey(tab);
          const isActive = key === activeKey;
          if (tab.kind === "agent") {
            const agent = agentMap.get(tab.agentId);
            if (!agent) {
              if (!loading) return null;
              return (
                <TabSkeleton
                  key={key}
                  active={isActive}
                  label={tab.label ?? "Workspace bot"}
                  labelClassName="max-w-[10.5rem]"
                />
              );
            }
            const agentThread = threadMap.get(agent.primaryThreadId);
            const agentStatus = resolveAgentActivityStatus(
              agent,
              agentThread,
              agentWork[agent.id]?.delegations,
            );
            const cue = agentTabCue(agent, agentStatus);
            return (
              <WorkspaceTabButton
                key={key}
                label={agent.name}
                active={isActive}
                menu={tabMenu(key, index, false)}
                onSelect={() =>
                  void navigate({ to: "/bots/$agentId", params: { agentId: agent.id } })
                }
                onPrefetch={() => void loadAgentDetail(agent.id).catch(() => undefined)}
              >
                <LiveBotIdenticon
                  agent={agent}
                  status={agentStatus}
                  thread={agentThread}
                  size="sm"
                  className="size-[1.125rem]"
                />
                <span className="max-w-[10.5rem] truncate font-medium">{agent.name}</span>
                <TabStatus cue={cue} />
              </WorkspaceTabButton>
            );
          }

          const thread = threadMap.get(tab.threadId);
          if (!thread) {
            if (!loading) return null;
            return (
              <TabSkeleton
                key={key}
                active={isActive}
                label={tab.label ?? "Workspace thread"}
                labelClassName="max-w-[11rem]"
              />
            );
          }
          const workerParent = workerParents.get(thread.id);
          const leading = (
            <ThreadTabLeading thread={thread} workerParent={workerParent} active={isActive} />
          );

          if (key === renamingKey) {
            return (
              <WorkspaceTabEditor
                key={key}
                active={isActive}
                title={thread.title}
                onDone={(title) => finishRename(thread.id, title)}
              >
                {leading}
              </WorkspaceTabEditor>
            );
          }

          return (
            <WorkspaceTabButton
              key={key}
              label={thread.title}
              active={isActive}
              menu={tabMenu(key, index, true)}
              onSelect={() =>
                void navigate({ to: "/threads/$threadId", params: { threadId: thread.id } })
              }
              onPrefetch={() => void loadThreadDetail(thread.id).catch(() => undefined)}
            >
              {leading}
              <span className="max-w-[11rem] truncate font-medium">{thread.title}</span>
              <TabStatus cue={threadTabCue(thread)} />
            </WorkspaceTabButton>
          );
        })}

        <Button
          variant="ghost"
          size="icon"
          aria-label="New thread"
          onClick={onNewThread}
          className="desktop-no-drag shrink-0 text-fg-muted hover:text-fg"
        >
          <Icon icon={PlusIcon} />
        </Button>
      </div>

      <div ref={setSlot} className="desktop-no-drag ml-auto flex shrink-0 items-center gap-0.5" />
    </header>
  );
}

function TabSkeleton({
  active,
  label,
  labelClassName,
}: {
  readonly active: boolean;
  readonly label: string;
  readonly labelClassName: string;
}) {
  return (
    <div
      role="tab"
      aria-selected={active}
      className={cn(tabClass(active), active ? "text-fg" : "text-fg-secondary")}
    >
      <Skeleton loading label="Loading tab">
        <span className="flex items-center gap-2 font-medium text-fg">
          <SkulletSampleMarker />
          <span skullet-block="" className="size-[1.125rem] shrink-0 rounded-[0.25rem]" />
          <span className={cn("truncate", labelClassName)}>{label}</span>
        </span>
      </Skeleton>
    </div>
  );
}
