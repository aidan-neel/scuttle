import { ContextMenu } from "@base-ui/react/context-menu";
import {
  DangerCircle as DangerCircleIcon,
  Pin as PinIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { Agent } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { AgentContextMenuContent } from "@/components/agents/AgentActionsMenu.tsx";
import { AgentProfileDialog } from "@/components/agents/AgentProfileDialog.tsx";
import { AgentWorkersModal } from "@/components/agents/AgentWorkersModal.tsx";
import { crewKeyLabel } from "@/components/agents/crewModel.ts";
import { REMOVE_AGENT_DESCRIPTION } from "@/components/agents/removeAgentCopy.ts";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SidebarAgentListSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import {
  type AgentActivityStatus,
  findWorkersNeedingYou,
  formatAgentNeedsYouLabel,
  formatAgentWorkingLabel,
  resolveAgentActivityStatus,
} from "@/lib/agentStatus.ts";
import { compareIsoDesc } from "@/lib/collections.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { removalNeighbors, useRemovalFocus } from "@/lib/removalFocus.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AgentLiveSubtitle } from "./AgentLiveSubtitle.tsx";
import { LiveBotIdenticon } from "./BotIdenticonLive.tsx";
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
          {formatAgentNeedsYouLabel(status.needsYou)}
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
  const { deleteAgent, loadAgentDetail } = useWorkspaceActions();
  const navigate = useNavigate();

  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [sort, setSort] = useState<AgentSort>("recent");
  const [profileAgent, setProfileAgent] = useState<Agent | null>(null);
  const [profileMounted, setProfileMounted] = useState(false);
  const profileFocus = useOpenerReturnFocus();
  const menuRowRef = useRef<HTMLElement | null>(null);
  const [removing, setRemoving] = useState<Agent | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const newBotRef = useRef<HTMLButtonElement | null>(null);
  const removalFocus = useRemovalFocus();
  const [workersAgent, setWorkersAgent] = useState<Agent | null>(null);
  const [workersOpen, setWorkersOpen] = useState(false);

  const prefetchAgent = (agent: Agent) => {
    void loadAgentDetail(agent.id).catch(() => undefined);
  };

  const openProfile = (agent: Agent, opener: HTMLElement | null) => {
    prefetchAgent(agent);
    profileFocus.rememberOpener(opener);
    setProfileMounted(true);
    setProfileAgent(agent);
  };

  const threadsById = new Map(threads.map((thread) => [thread.id, thread]));

  const agentsByThread = new Map(agents.map((agent) => [agent.primaryThreadId, agent]));

  const workersNeedingYou = (agent: Agent): ReadonlyArray<string> =>
    findWorkersNeedingYou(
      agent,
      [...delegationLinks, ...(agentWork[agent.id]?.delegations ?? [])],
      threadsById,
    ).map((worker) => agentsByThread.get(worker.childThreadId)?.name ?? crewKeyLabel(worker));

  const statusForAgent = (agent: Agent, waitingWorkers: number): AgentActivityStatus =>
    resolveAgentActivityStatus(
      agent,
      threadsById.get(agent.primaryThreadId),
      agentWork[agent.id]?.delegations,
      waitingWorkers,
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
        addRef={newBotRef}
        menu={menu}
      />

      <Skeleton loading={showSkeleton} label="Loading bots">
        {showSkeleton ? (
          <SidebarAgentListSkeleton count={skeletonCount} />
        ) : (
          <ul ref={listRef} className="mt-0.5 flex flex-col gap-px">
            {orderedAgents.map((agent) => {
              const isFiltered = filterProjectId === agent.projectId;
              const isCurrent = pathname === `/bots/${agent.id}`;
              const isSelected = isCurrent || isFiltered;
              const waitingWorkers = workersNeedingYou(agent);
              const status = statusForAgent(agent, waitingWorkers.length);
              return (
                <li key={agent.id}>
                  <ContextMenu.Root>
                    <ContextMenu.Trigger
                      render={
                        <button
                          type="button"
                          tabIndex={0}
                          data-agent-row={agent.id}
                          aria-current={isSelected ? "page" : undefined}
                          onClick={() => openAgent(agent)}
                          onContextMenu={(event) => {
                            menuRowRef.current = event.currentTarget;
                          }}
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
                        <LiveBotIdenticon
                          agent={agent}
                          status={status}
                          thread={threadsById.get(agent.primaryThreadId)}
                          size="lg"
                        />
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
                          <AgentLiveSubtitle agent={agent} workersNeedingYou={waitingWorkers} />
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
                      opener={() => menuRowRef.current}
                      handlers={{
                        onOpenProfile: (opener) => openProfile(agent, opener),
                        onRequestRemove: () => setRemoving(agent),
                        onOpenWorkers: () => {
                          setWorkersAgent(agent);
                          setWorkersOpen(true);
                        },
                        isFiltered,
                        onToggleFilter: () => onFilterChange(isFiltered ? null : agent.projectId),
                      }}
                    />
                  </ContextMenu.Root>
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
          onRequestRemove={
            liveProfileAgent === null ? undefined : () => setRemoving(liveProfileAgent)
          }
          returnFocus={profileFocus.returnFocus}
        />
      )}

      {workersAgent !== null && (
        <AgentWorkersModal
          agent={workersAgent}
          open={workersOpen && agents.some((candidate) => candidate.id === workersAgent.id)}
          onOpenChange={setWorkersOpen}
        />
      )}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={`Remove ${removing?.name ?? "bot"}?`}
        description={REMOVE_AGENT_DESCRIPTION}
        confirmLabel="Remove bot"
        returnFocus={removalFocus.returnFocus}
        onConfirm={async () => {
          if (removing === null) return;
          const rows = [
            ...(listRef.current?.querySelectorAll<HTMLElement>("[data-agent-row]") ?? []),
          ];
          const neighbors = removalNeighbors(rows, (row) => row.dataset.agentRow === removing.id);
          await deleteAgent(removing.id);
          removalFocus.afterRemoval([...neighbors, newBotRef.current]);
          if (filterProjectId === removing.projectId) onFilterChange(null);
          if (pathname === `/bots/${removing.id}`) void navigate({ to: "/" });
        }}
      />
    </section>
  );
}
