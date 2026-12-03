import { ContextMenu } from "@base-ui/react/context-menu";
import {
  DangerCircle as DangerCircleIcon,
  Pin as PinIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { Agent, Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { AgentContextMenuContent } from "@/components/agents/AgentActionsMenu.tsx";
import { AgentProfileDialog } from "@/components/agents/AgentProfileDialog.tsx";
import { REMOVE_AGENT_DESCRIPTION } from "@/components/agents/removeAgentCopy.ts";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { SidebarAgentListSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import {
  type AgentActivityStatus,
  formatAgentWorkingLabel,
  resolveAgentActivityStatus,
} from "@/lib/agentStatus.ts";
import { compareIsoDesc } from "@/lib/collections.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { markdownToPlainText } from "@/lib/plainText.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AgentWorkerList } from "./AgentWorkerList.tsx";
import { collectAgentWorkers, isWorkerListExpanded } from "./agentWorkers.ts";
import { SectionHeader, type SectionMenuEntry } from "./SectionHeader.tsx";
import { sidebarRowSurface } from "./sidebarRow.ts";

export type AgentSort = "recent" | "name";

const SORT_OPTIONS = [
  { value: "recent", label: "Recent" },
  { value: "name", label: "Name" },
] as const satisfies ReadonlyArray<{ value: AgentSort; label: string }>;

export const orderAgents = (agents: ReadonlyArray<Agent>, sort: AgentSort): ReadonlyArray<Agent> =>
  agents.toSorted((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return sort === "name"
      ? a.name.localeCompare(b.name)
      : compareIsoDesc(a.updatedAt, b.updatedAt);
  });

const agentSubtitle = (agent: Agent) =>
  markdownToPlainText(agent.lastSummary ?? "") || agent.purpose.trim() || agent.projectName;

function AgentRowStatus({
  status,
  updatedAt,
}: {
  readonly status: AgentActivityStatus;
  readonly updatedAt: string;
}) {
  switch (status.kind) {
    case "working": {
      const label = formatAgentWorkingLabel(status.activeDelegations);
      return (
        <span className="flex h-5 shrink-0 items-center gap-1.5 text-label font-medium text-input">
          <DotSpinner variant="working" label={label} className="size-[0.9375rem] text-input" />
          {label}
        </span>
      );
    }
    case "needs-input":
      return (
        <span className="flex h-5 shrink-0 items-center gap-1 text-label font-medium text-input">
          <Icon icon={QuestionCircleIcon} className="size-[0.9375rem]" />
          Input
        </span>
      );
    case "error":
      return (
        <span className="flex h-5 shrink-0 items-center gap-1 text-label font-medium text-danger">
          <Icon icon={DangerCircleIcon} className="size-[0.9375rem]" />
          Error
        </span>
      );
    case "idle":
      return (
        <span className="flex h-5 shrink-0 items-center text-meta text-fg-muted tabular-nums">
          {formatRelativeAge(updatedAt)}
        </span>
      );
  }
}

interface AgentListProps {
  readonly filterProjectId: ProjectId | null;
  readonly onFilterChange: (projectId: ProjectId | null) => void;
  readonly onCreateAgent: () => void;
}

export function AgentList({ filterProjectId, onFilterChange, onCreateAgent }: AgentListProps) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const threads = useWorkspaceSelector((s) => s.threads);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const delegationLinks = useWorkspaceSelector((s) => s.delegationLinks);
  const loading = useWorkspaceSelector((s) => s.loading);
  const { deleteAgent, loadAgentDetail, loadThreadDetail } = useWorkspaceActions();
  const navigate = useNavigate();

  const prefetchAgent = (agent: Agent) => {
    void loadAgentDetail(agent.id).catch(() => undefined);
  };
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [sort, setSort] = useState<AgentSort>("recent");
  const [profileAgent, setProfileAgent] = useState<Agent | null>(null);
  const [profileMounted, setProfileMounted] = useState(false);
  const [removing, setRemoving] = useState<Agent | null>(null);
  const [workersExpanded, setWorkersExpanded] = useState<Readonly<Record<string, boolean>>>({});
  const [workersShowAll, setWorkersShowAll] = useState<ReadonlySet<string>>(new Set());

  const openProfile = (agent: Agent) => {
    prefetchAgent(agent);
    setProfileMounted(true);
    setProfileAgent(agent);
  };

  const requestRemove = (agent: Agent) => {
    setRemoving(agent);
  };

  const threadsById = new Map<string, Thread>();
  for (const thread of threads) {
    threadsById.set(thread.id, thread);
  }

  const statusForAgent = (agent: Agent): AgentActivityStatus =>
    resolveAgentActivityStatus(
      agent,
      threadsById.get(agent.primaryThreadId),
      agentWork[agent.id]?.delegations,
    );

  const clearFilter: SectionMenuEntry = {
    kind: "action",
    label: "Clear filter",
    onSelect: () => onFilterChange(null),
  };
  const menu: ReadonlyArray<SectionMenuEntry> = [
    {
      kind: "choice",
      label: "Sort by",
      value: sort,
      options: SORT_OPTIONS,
      onValueChange: (value) => setSort(value === "name" ? "name" : "recent"),
    },
    { kind: "separator" },
    { kind: "action", label: "New bot", onSelect: onCreateAgent },
    ...(filterProjectId === null ? [] : [clearFilter]),
  ];

  const openAgent = (agent: Agent) =>
    void navigate({ to: "/bots/$agentId", params: { agentId: agent.id } });

  const currentThreadId = pathname.startsWith("/threads/")
    ? decodeURIComponent(pathname.slice("/threads/".length))
    : null;
  const openWorker = (threadId: string) =>
    void navigate({ to: "/threads/$threadId", params: { threadId } });
  const prefetchWorker = (threadId: string) => {
    void loadThreadDetail(threadId).catch(() => undefined);
  };

  const orderedAgents = orderAgents(agents, sort);
  const pinnedCount = orderedAgents.reduce((count, agent) => count + (agent.pinned ? 1 : 0), 0);
  const unpinnedCount = orderedAgents.length - pinnedCount;
  const [skeletonHints] = useState(readSidebarSkeletonHints);

  useEffect(() => {
    if (loading) return;
    patchSidebarSkeletonHints({
      pinnedAgents: pinnedCount,
      unpinnedAgents: unpinnedCount,
    });
  }, [loading, pinnedCount, unpinnedCount]);

  const skeletonCount = skeletonHints.pinnedAgents + skeletonHints.unpinnedAgents;
  const showSkeleton = loading && agents.length === 0 && skeletonCount > 0;

  const liveProfileAgent =
    profileAgent === null
      ? null
      : (agents.find((candidate) => candidate.id === profileAgent.id) ?? null);

  return (
    <section aria-labelledby="agents-heading">
      <SectionHeader
        id="agents-heading"
        title="Bots"
        addLabel="New bot"
        onAdd={onCreateAgent}
        menu={menu}
      />

      <Skeleton loading={showSkeleton} label="Loading bots">
        {showSkeleton ? (
          <SidebarAgentListSkeleton count={skeletonCount} />
        ) : (
          <ul className="mt-0.5 flex flex-col gap-px">
            {orderedAgents.map((agent) => {
              const isFiltered = filterProjectId === agent.projectId;
              const isCurrent = pathname === `/bots/${agent.id}`;
              const isSelected = isCurrent || isFiltered;
              const status = statusForAgent(agent);
              const workers = collectAgentWorkers(agent, delegationLinks, agentWork);
              const workersOpen = isWorkerListExpanded(
                workersExpanded[agent.id],
                workers,
                currentThreadId,
              );
              return (
                <li key={agent.id}>
                  <ContextMenu.Root>
                    <ContextMenu.Trigger
                      render={
                        <button
                          type="button"
                          aria-current={isSelected ? "page" : undefined}
                          onClick={() => openAgent(agent)}
                          onMouseEnter={() => prefetchAgent(agent)}
                          onFocus={() => prefetchAgent(agent)}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-row p-2 text-left outline-none focus-visible:shadow-(--shadow-focus)",
                            isFiltered && !isCurrent ? "bg-fg/7" : sidebarRowSurface(isCurrent),
                            isCurrent &&
                              "focus-visible:shadow-[var(--shadow-focus),var(--shadow-raised)]",
                          )}
                        />
                      }
                    >
                      <span className="relative inline-flex shrink-0">
                        <Identicon name={agent.name} style={agent.identiconStyle} size="lg" />
                        {status.kind !== "idle" && (
                          <span
                            aria-hidden
                            className={cn(
                              "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-chrome",
                              status.kind === "error" ? "bg-danger" : "bg-input",
                            )}
                          />
                        )}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-body font-semibold text-fg">
                            {agent.name}
                          </span>
                          <AgentRowStatus status={status} updatedAt={agent.updatedAt} />
                        </span>
                        <span className="flex items-center gap-1.5 text-label">
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate",
                              agent.needsAttention ? "text-input" : "text-fg-muted",
                            )}
                          >
                            {agentSubtitle(agent)}
                          </span>
                          {agent.pinned && (
                            <Icon
                              icon={PinIcon}
                              label="Pinned"
                              className="size-[0.8125rem] shrink-0 text-fg-muted"
                            />
                          )}
                        </span>
                      </span>
                    </ContextMenu.Trigger>
                    <AgentContextMenuContent
                      agent={agent}
                      handlers={{
                        onOpenProfile: () => openProfile(agent),
                        onRequestRemove: () => requestRemove(agent),
                        isFiltered,
                        onToggleFilter: () => onFilterChange(isFiltered ? null : agent.projectId),
                      }}
                    />
                  </ContextMenu.Root>
                  {workers.length > 0 && (
                    <AgentWorkerList
                      agentId={agent.id}
                      agentName={agent.name}
                      workers={workers}
                      expanded={workersOpen}
                      showAll={workersShowAll.has(agent.id)}
                      currentThreadId={currentThreadId}
                      onToggle={() =>
                        setWorkersExpanded((prev) => ({ ...prev, [agent.id]: !workersOpen }))
                      }
                      onShowAll={() => setWorkersShowAll((prev) => new Set(prev).add(agent.id))}
                      onOpen={openWorker}
                      onPrefetch={prefetchWorker}
                    />
                  )}
                </li>
              );
            })}
            {agents.length === 0 && !loading && (
              <li className="px-2 py-2 text-label text-fg-muted">
                No bots yet. Press + to create one.
              </li>
            )}
          </ul>
        )}
      </Skeleton>

      {(profileMounted || liveProfileAgent !== null) && (
        <AgentProfileDialog
          agent={liveProfileAgent}
          open={liveProfileAgent !== null}
          onOpenChange={(next) => !next && setProfileAgent(null)}
          {...(liveProfileAgent !== null
            ? { onRequestRemove: () => requestRemove(liveProfileAgent) }
            : {})}
        />
      )}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={`Remove ${removing?.name ?? "bot"}?`}
        description={REMOVE_AGENT_DESCRIPTION}
        confirmLabel="Remove bot"
        onConfirm={async () => {
          if (removing === null) return;
          await deleteAgent(removing.id);
          if (filterProjectId === removing.projectId) onFilterChange(null);
          if (pathname === `/bots/${removing.id}`) void navigate({ to: "/" });
        }}
      />
    </section>
  );
}
