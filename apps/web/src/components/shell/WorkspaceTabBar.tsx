import { GitMerge as GitMergeIcon, Plus as PlusIcon } from "@mynaui/icons-react";
import type { Agent, AgentDelegation, Thread } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type RefObject, useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import { resolveAgentActivityStatus } from "@/lib/agentStatus.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  closeOpenTab,
  closeOtherTabs,
  closeTabsToRight,
  syncTabLabels,
  tabFromPathname,
  tabKey,
  tabPath,
  upsertOpenTab,
  type TabCloseResult,
  type WorkspaceTab,
} from "@/lib/workspaceTabs.ts";
import { updateOpenTabs, useOpenTabs } from "@/lib/workspaceTabsStore.ts";
import { ExpandSidebarButton } from "./SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "./WindowControls.tsx";
import { useWorkspaceHeaderSlot } from "./WorkspaceHeaderContext.tsx";
import {
  ActiveTabIndicator,
  agentTabCue,
  SubagentsMenu,
  TAB_CLASS,
  type TabMenuActions,
  TabStatus,
  threadTabCue,
  WorkspaceTabButton,
} from "./WorkspaceTabParts.tsx";

const agentMapCache = new WeakMap<ReadonlyArray<Agent>, Map<string, Agent>>();
const threadMapCache = new WeakMap<ReadonlyArray<Thread>, Map<string, Thread>>();

const getAgentMap = (agents: ReadonlyArray<Agent>): Map<string, Agent> => {
  let map = agentMapCache.get(agents);
  if (map === undefined) {
    map = new Map<string, Agent>();
    for (const agent of agents) map.set(agent.id, agent);
    agentMapCache.set(agents, map);
  }
  return map;
};

const getThreadMap = (threads: ReadonlyArray<Thread>): Map<string, Thread> => {
  let map = threadMapCache.get(threads);
  if (map === undefined) {
    map = new Map<string, Thread>();
    for (const thread of threads) map.set(thread.id, thread);
    threadMapCache.set(threads, map);
  }
  return map;
};

export interface WorkspaceTabActions {
  readonly closeActiveTab: () => void;
  readonly cycleTab: (delta: 1 | -1) => void;
  readonly selectTab: (index: number) => void;
}

interface WorkspaceTabBarProps {
  readonly pathname: string;
  readonly onNewThread: () => void;
  readonly onVisibilityChange?: (visible: boolean) => void;
  readonly tabActionsRef?: RefObject<WorkspaceTabActions | null>;
}

export function WorkspaceTabBar({
  pathname,
  onNewThread,
  onVisibilityChange,
  tabActionsRef,
}: WorkspaceTabBarProps) {
  const navigate = useNavigate();
  const { setSlot } = useWorkspaceHeaderSlot();
  const loading = useWorkspaceSelector((s) => s.loading);
  const agents = useWorkspaceSelector((s) => s.agents);
  const threads = useWorkspaceSelector((s) => s.threads);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const { loadAgentDetail, loadThreadDetail } = useWorkspaceActions();
  const [tabList, setTabList] = useState<HTMLDivElement | null>(null);
  const software = isSoftwareRenderer();

  const activeTab = tabFromPathname(pathname);
  const activeKey = activeTab ? tabKey(activeTab) : null;

  const storedTabs = useOpenTabs();
  const tabs = activeTab ? upsertOpenTab(storedTabs, activeTab) : storedTabs;

  useEffect(() => {
    if (activeTab === null) return;
    updateOpenTabs((prev) => upsertOpenTab(prev, activeTab));
  }, [activeKey]);

  useEffect(() => {
    if (loading) return;
    const validAgents = getAgentMap(agents);
    const validThreads = getThreadMap(threads);
    const agentLabels = new Map<string, string>();
    for (const agent of agents) agentLabels.set(agent.id, agent.name);
    const threadLabels = new Map<string, string>();
    for (const thread of threads) threadLabels.set(thread.id, thread.title);
    updateOpenTabs((prev) => {
      const allValid = prev.every((tab) =>
        tab.kind === "agent" ? validAgents.has(tab.agentId) : validThreads.has(tab.threadId),
      );
      const pruned = allValid
        ? prev
        : prev.filter((tab) =>
            tab.kind === "agent" ? validAgents.has(tab.agentId) : validThreads.has(tab.threadId),
          );
      return syncTabLabels(pruned, agentLabels, threadLabels);
    });
  }, [loading, agents, threads]);

  const isEligibleRoute = pathname.startsWith("/threads/") || pathname.startsWith("/agents/");
  const visible = isEligibleRoute && activeTab !== null;

  const applyTabClose = (result: TabCloseResult) => {
    if (result.tabs === tabs) return;
    updateOpenTabs(() => result.tabs);
    const isOpen = (list: ReadonlyArray<WorkspaceTab>) =>
      list.some((tab) => tabKey(tab) === activeKey);
    if (activeKey === null || !isOpen(tabs) || isOpen(result.tabs)) return;
    void navigate({ to: result.nextActive ? tabPath(result.nextActive) : "/" });
  };

  const handleCloseTab = (keyToClose: string) =>
    applyTabClose(closeOpenTab(tabs, keyToClose, activeKey));

  const tabMenu = (key: string, index: number): TabMenuActions => ({
    close: () => handleCloseTab(key),
    closeOthers: tabs.length > 1 ? () => applyTabClose(closeOtherTabs(tabs, key, activeKey)) : null,
    closeToRight:
      index < tabs.length - 1 ? () => applyTabClose(closeTabsToRight(tabs, key, activeKey)) : null,
  });

  useEffect(() => {
    if (tabActionsRef === undefined) return;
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
        const target = tabs[index];
        if (target !== undefined) void navigate({ to: tabPath(target) });
      },
    };
    return () => {
      tabActionsRef.current = null;
    };
  });

  useEffect(() => {
    onVisibilityChange?.(visible);
  }, [visible, onVisibilityChange]);

  if (!visible) return null;

  const agentMap = getAgentMap(agents);
  const threadMap = getThreadMap(threads);

  const delegationByChildThread = new Map<
    string,
    { readonly agent: Agent; readonly delegation: AgentDelegation }
  >();
  for (const agent of agents) {
    const delegations = agentWork[agent.id]?.delegations ?? [];
    for (const delegation of delegations) {
      delegationByChildThread.set(delegation.childThreadId, { agent, delegation });
    }
  }

  const focusedAgent: Agent | null = (() => {
    if (activeTab?.kind === "agent") {
      return agentMap.get(activeTab.agentId) ?? null;
    }
    if (activeTab?.kind === "thread") {
      return delegationByChildThread.get(activeTab.threadId)?.agent ?? null;
    }
    return null;
  })();
  const focusedDelegations = focusedAgent ? (agentWork[focusedAgent.id]?.delegations ?? []) : [];

  return (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      className="desktop-drag flex h-11 shrink-0 items-center gap-1.5 border-b border-line pr-[calc(0.75rem+var(--desktop-controls-inset))] pl-2.5"
    >
      <ExpandSidebarButton className="-mr-1.5 shrink-0" contentClassName="pr-1.5" divider />
      <div
        ref={setTabList}
        role="tablist"
        aria-label="Open sessions"
        className="scrollbar-none relative flex min-w-0 items-center gap-1 overflow-x-auto py-1"
      >
        <ActiveTabIndicator list={tabList} software={software} />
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
                  label={tab.label ?? "Workspace agent"}
                  labelClassName="max-w-[10.5rem]"
                />
              );
            }
            const cue = agentTabCue(
              agent,
              resolveAgentActivityStatus(
                agent,
                threadMap.get(agent.primaryThreadId),
                agentWork[agent.id]?.delegations,
              ),
            );
            return (
              <WorkspaceTabButton
                key={key}
                label={agent.name}
                active={isActive}
                menu={tabMenu(key, index)}
                onSelect={() =>
                  void navigate({ to: "/agents/$agentId", params: { agentId: agent.id } })
                }
                onPrefetch={() => void loadAgentDetail(agent.id).catch(() => undefined)}
              >
                <Identicon
                  name={agent.name}
                  style={agent.identiconStyle}
                  size="sm"
                  className="size-[1.125rem] rounded-[0.25rem]"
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
          const delegationMatch = delegationByChildThread.get(thread.id);
          const workerSummary = thread.worker?.summary;
          return (
            <WorkspaceTabButton
              key={key}
              label={workerSummary ? `${thread.title} · ${workerSummary}` : thread.title}
              active={isActive}
              menu={tabMenu(key, index)}
              onSelect={() =>
                void navigate({ to: "/threads/$threadId", params: { threadId: thread.id } })
              }
              onPrefetch={() => void loadThreadDetail(thread.id).catch(() => undefined)}
            >
              {delegationMatch ? (
                <span
                  title={`Subagent of ${delegationMatch.agent.name}`}
                  className="flex shrink-0 items-center gap-1 text-fg-muted"
                >
                  <Identicon
                    name={delegationMatch.agent.name}
                    style={delegationMatch.agent.identiconStyle}
                    size="sm"
                    className="size-[1.125rem] rounded-[0.25rem]"
                  />
                  <Icon icon={GitMergeIcon} className="size-[0.8125rem]" />
                </span>
              ) : (
                <Identicon
                  name={thread.projectName}
                  size="sm"
                  className="size-[1.125rem] rounded-[0.25rem]"
                />
              )}
              <span className="max-w-[11rem] truncate font-medium">{thread.title}</span>
              {workerSummary && (
                <span className="max-w-[9rem] truncate text-fg-muted">{workerSummary}</span>
              )}
              <TabStatus cue={threadTabCue(thread)} />
            </WorkspaceTabButton>
          );
        })}

        {focusedAgent && focusedDelegations.length > 0 && (
          <SubagentsMenu
            agent={focusedAgent}
            delegations={focusedDelegations}
            activePathname={pathname}
          />
        )}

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

      <div ref={setSlot} className="desktop-no-drag ml-auto flex shrink-0 items-center gap-1.5" />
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
      className={cn(TAB_CLASS, active ? "text-fg" : "text-fg-secondary")}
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
