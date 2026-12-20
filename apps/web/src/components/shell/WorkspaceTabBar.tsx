import { threadDestination } from "@/lib/workspaceScope.ts";
import type { Agent, Thread } from "@scuttle/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import { mapWorkerParents } from "@/components/agents/crewModel.ts";
import {
  countWorkingWorkers,
  findWorkersNeedingYou,
  resolveAgentActivityStatus,
} from "@/lib/agentStatus.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { createWorkspaceTabRestore, storedTabsForRoute } from "@/lib/workspaceTabRestore.ts";
import {
  canCloseToRight,
  closeOpenTab,
  closeOtherTabs,
  closeTabsToRight,
  convertPromotedThreadTabs,
  readStoredTabs,
  shortcutTabIndex,
  showsWorkspaceTabBar,
  syncTabLabels,
  tabFromPathname,
  tabKey,
  tabPath,
  threadTabIds,
  pruneSettledTabs,
  updateStoredTabs,
  type TabCloseResult,
  type WorkspaceTab,
  writeStoredTabs,
} from "@/lib/workspaceTabs.ts";
import { markdownToPlainText } from "./agentSubtitleText.ts";
import { LiveBotIdenticon } from "./BotIdenticonLive.tsx";
import { LazyRenameThreadDialog } from "./lazyDialogs.ts";
import type { RenameThreadTarget } from "./RenameThreadDialog.tsx";
import { useTabListScroll } from "./useTabListScroll.ts";
import { useWorkspaceHeaderSlot } from "./WorkspaceHeaderContext.tsx";
import {
  agentTabCue,
  tabClass,
  type TabMenuActions,
  TabLiveElapsed,
  TabStatus,
  ThreadTab,
  ThreadTabLeading,
  threadTabCue,
  WorkspaceTabButton,
} from "./WorkspaceTabParts.tsx";
import { WorkspaceTabOverflow, type OverflowTabItem } from "./WorkspaceTabOverflow.tsx";
import { WorkspaceNavigation, type WorkspaceNavigationProps } from "./WorkspaceNavigation.tsx";
import { WorkspaceTabStrip, type TitleBarProps } from "./WorkspaceTabStrip.tsx";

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

const tabLabel = (
  tab: WorkspaceTab,
  agentMap: ReadonlyMap<string, Agent>,
  threadMap: ReadonlyMap<string, Thread>,
): string => {
  const live =
    tab.kind === "agent" ? agentMap.get(tab.agentId)?.name : threadMap.get(tab.threadId)?.title;
  return live ?? tab.label ?? "Workspace tab";
};

const tabElement = (list: HTMLElement | null, key: string): HTMLElement | null =>
  Array.from(list?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []).find(
    (el) => el.dataset.tabKey === key,
  ) ?? null;

export interface WorkspaceTabActions {
  readonly closeActiveTab: () => void;
  readonly cycleTab: (delta: 1 | -1) => void;
  readonly selectTab: (index: number) => void;
}

interface WorkspaceTabBarProps extends TitleBarProps, WorkspaceNavigationProps {
  readonly pathname: string;
  readonly onNewThread: () => void;
  readonly tabActionsRef: RefObject<WorkspaceTabActions | null>;
}

export function WorkspaceTabBar({
  pathname,
  onNewThread,
  titleBarRef,
  chrome,
  sidebar,
  onToggleSidebar,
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
  const [renamingThread, setRenamingThread] = useState<RenameThreadTarget | null>(null);
  const renameFocus = useOpenerReturnFocus();

  const activeTab = tabFromPathname(pathname);
  const activeKey = activeTab ? tabKey(activeTab) : null;
  const tabListOverflowing = useTabListScroll(tabList, activeKey);

  const [launch] = useState(() => createWorkspaceTabRestore(router.history));
  const [stored, setStored] = useState(() =>
    storedTabsForRoute(readStoredTabs(), pathname, launch.isPending()),
  );
  const { tabs } = stored;

  useEffect(() => {
    launch.restore(stored, { loading, error, agents, threads });
  }, [launch, stored, loading, error, agents, threads]);

  useEffect(() => {
    setStored((prev) => storedTabsForRoute(prev, pathname, launch.isPending()));
  }, [launch, pathname]);

  useEffect(() => {
    if (loading || error !== null) return;
    const agentLabels = new Map(agents.map((agent) => [agent.id, agent.name]));
    const threadLabels = new Map(threads.map((thread) => [thread.id, thread.title]));
    const agentIds = new Set(agentLabels.keys());
    const threadIds = threadTabIds(threads, agents);

    setStored((prev) => {
      const converted = convertPromotedThreadTabs(prev, agents);
      const pruned = pruneSettledTabs(converted.tabs, { loading, error, agentIds, threadIds });
      const labeled = syncTabLabels(pruned, agentLabels, threadLabels);

      return updateStoredTabs(converted, labeled);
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

  const agentMap = getAgentMap(agents);
  const threadMap = getThreadMap(threads);
  const resolvesTab = (tab: WorkspaceTab) =>
    tab.kind === "agent" ? agentMap.has(tab.agentId) : threadMap.has(tab.threadId);
  const drawnTabs = tabs.filter((tab) => loading || resolvesTab(tab));
  const drawnKeys = drawnTabs.map(tabKey);

  const renameTab = (key: string, target: RenameThreadTarget) => {
    renameFocus.rememberOpener(tabElement(tabList, key));
    setRenamingThread(target);
  };

  const tabMenu = (key: string, renameTarget: RenameThreadTarget | null): TabMenuActions => ({
    rename: renameTarget !== null ? () => renameTab(key, renameTarget) : null,
    close: () => handleCloseTab(key),
    closeOthers:
      drawnKeys.length > 1 ? () => applyTabClose(closeOtherTabs(tabs, key, activeKey)) : null,
    closeToRight: canCloseToRight(drawnKeys, key)
      ? () => applyTabClose(closeTabsToRight(tabs, key, activeKey))
      : null,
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

  if (!visible) return null;

  const workerParents = mapWorkerParents(agents, delegationLinks, agentWork);

  const agentActivity = (agent: Agent) => {
    const thread = threadMap.get(agent.primaryThreadId);
    const delegations = agentWork[agent.id]?.delegations;
    const needingYou = findWorkersNeedingYou(
      agent,
      [...delegationLinks, ...(delegations ?? [])],
      threadMap,
    );
    const status = resolveAgentActivityStatus(
      thread,
      countWorkingWorkers(agent, delegations ?? delegationLinks, threadMap),
      needingYou.length,
    );

    return { thread, status };
  };

  const agentIcon = (agent: Agent, activity: ReturnType<typeof agentActivity>) => (
    <LiveBotIdenticon
      agent={agent}
      status={activity.status}
      thread={activity.thread}
      size="sm"
      className="size-4.5 [[aria-selected=true]_&]:size-4.75"
    />
  );

  const threadIcon = (thread: Thread, active: boolean) => (
    <ThreadTabLeading thread={thread} workerParent={workerParents.get(thread.id)} active={active} />
  );

  const tabIcon = (tab: WorkspaceTab, active: boolean): ReactNode => {
    if (tab.kind === "agent") {
      const agent = agentMap.get(tab.agentId);
      return agent === undefined ? null : agentIcon(agent, agentActivity(agent));
    }

    const thread = threadMap.get(tab.threadId);
    return thread === undefined ? null : threadIcon(thread, active);
  };

  const buildOverflowItems = (): ReadonlyArray<OverflowTabItem> =>
    drawnTabs.map((tab) => {
      const key = tabKey(tab);
      const active = key === activeKey;

      return {
        tab,
        key,
        label: tabLabel(tab, agentMap, threadMap),
        icon: tabIcon(tab, active),
        active,
      };
    });

  return (
    <>
      <WorkspaceTabStrip
        listRef={setTabList}
        slotRef={setSlot}
        onNewThread={onNewThread}
        titleBarRef={titleBarRef}
        chrome={chrome}
        navigation={<WorkspaceNavigation sidebar={sidebar} onToggleSidebar={onToggleSidebar} />}
        overflow={
          <WorkspaceTabOverflow
            list={tabList}
            items={buildOverflowItems}
            onSelect={(tab) => void navigate({ to: tabPath(tab) })}
            overflowing={tabListOverflowing}
          />
        }
      >
        {tabs.map((tab) => {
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
                  label={tab.label ?? "Workspace agent"}
                  labelClassName="max-w-[10.5rem]"
                />
              );
            }
            const activity = agentActivity(agent);
            const cue = agentTabCue(agent, activity.status);
            const title = activity.thread?.title;
            const topic =
              isActive &&
              (title && title !== agent.name
                ? title
                : markdownToPlainText(agent.lastSummary ?? ""));
            return (
              <WorkspaceTabButton
                key={key}
                label={agent.name}
                tabKey={key}
                active={isActive}
                menu={tabMenu(key, null)}
                onSelect={() =>
                  void navigate({ to: "/bots/$agentId", params: { agentId: agent.id } })
                }
                onPrefetch={() => void loadAgentDetail(agent.id).catch(() => undefined)}
              >
                {agentIcon(agent, activity)}
                <span className="max-w-[10.5rem] truncate">{agent.name}</span>
                {topic && (
                  <span
                    title={topic}
                    className="flex min-w-0 items-center gap-1.75 font-[450] text-fg-secondary @max-[40rem]/header:hidden"
                  >
                    <span aria-hidden className="text-fg-faint">
                      /
                    </span>
                    <span className="max-w-46 truncate">{topic}</span>
                  </span>
                )}
                <TabLiveElapsed threadId={agent.primaryThreadId} active={isActive} />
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
          return (
            <ThreadTab
              key={key}
              title={thread.title}
              threadId={thread.id}
              tabKey={key}
              active={isActive}
              cue={threadTabCue(thread)}
              menu={tabMenu(key, { id: thread.id, title: thread.title })}
              onSelect={() => void navigate(threadDestination(thread))}
              onPrefetch={() => void loadThreadDetail(thread.id).catch(() => undefined)}
            >
              {threadIcon(thread, isActive)}
            </ThreadTab>
          );
        })}
      </WorkspaceTabStrip>
      <LazyMount when={renamingThread !== null} onDismiss={() => setRenamingThread(null)}>
        <LazyRenameThreadDialog
          thread={renamingThread}
          onOpenChange={(next) => !next && setRenamingThread(null)}
          onRename={(threadId, title) => renameThread(threadId, title)}
          returnFocus={renameFocus.returnFocus}
        />
      </LazyMount>
    </>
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
      className={cn(tabClass(active, label), active ? "text-fg" : "text-fg-secondary")}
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
