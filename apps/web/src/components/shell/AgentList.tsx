import { ContextMenu } from "@base-ui/react/context-menu";
import type { Agent, AgentDelegation, DelegationLink, Thread } from "@scuttle/contracts";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import type { ProjectId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { memo, useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { AgentContextMenuContent } from "@/components/agents/AgentActionsMenu.tsx";
import { crewKeyLabel } from "@/components/agents/crewModel.ts";
import { REMOVE_AGENT_DESCRIPTION } from "@/components/agents/removeAgentCopy.ts";
import { FleetAgentRow } from "@/components/environment/FleetRows.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { SidebarAgentListSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { findWorkersNeedingYou, resolveAgentActivityStatus } from "@/lib/agentStatus.ts";
import { compareIsoDesc } from "@/lib/collections.ts";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { removalNeighbors, useRemovalFocus } from "@/lib/removalFocus.ts";
import { memoByRefs } from "@/lib/refMemo.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { useUnifiedAgents, type UnifiedAgentRow } from "@/lib/useFleetThreads.ts";
import { cn } from "@/lib/utils";
import {
  useWorkspaceActions,
  useWorkspaceSelector,
  type WorkspaceState,
} from "@/lib/workspace.tsx";
import { AgentRowContent } from "./AgentRowContent.tsx";
import { LazyAgentProfileDialog, LazyAgentWorkersModal, LazyConfirmDialog } from "./lazyDialogs.ts";
import { SectionHeader, type SectionMenuEntry } from "./SectionHeader.tsx";
import { SidebarEmptyState } from "./SidebarEmptyState.tsx";
import { sidebarRowSurface } from "./sidebarRow.ts";

export type AgentSort = "recent" | "name";

const SORT_OPTIONS = [
  { value: "recent", label: "Recent" },
  { value: "name", label: "Name" },
] as const satisfies ReadonlyArray<{ value: AgentSort; label: string }>;

type AgentOrder = Pick<Agent, "pinned" | "name" | "updatedAt">;

const agentOf = (item: AgentOrder | { agent: AgentOrder }) => ("agent" in item ? item.agent : item);

export const orderAgents = <T extends AgentOrder | { agent: AgentOrder }>(
  agents: readonly T[],
  sort: AgentSort,
) =>
  agents.toSorted((left, right) => {
    const a = agentOf(left);
    const b = agentOf(right);
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;

    return sort === "name"
      ? a.name.localeCompare(b.name)
      : compareIsoDesc(a.updatedAt, b.updatedAt);
  });

const threadIndex = memoByRefs(
  (threads: ReadonlyArray<Thread>): ReadonlyMap<string, Thread> =>
    new Map(threads.map((thread) => [thread.id, thread])),
);

const agentsByPrimaryThread = memoByRefs(
  (agents: ReadonlyArray<Agent>): ReadonlyMap<string, Agent> =>
    new Map(agents.map((agent) => [agent.primaryThreadId, agent])),
);

const WORKER_SEPARATOR = "\n";

const EMPTY_BOT_AVATAR: BotAvatar = { shape: "orb", color: "gray" };

type AgentWorkEntry = { readonly delegations: ReadonlyArray<AgentDelegation> };

type SidebarAgentRow =
  | { readonly kind: "local"; readonly agent: Agent }
  | Exclude<UnifiedAgentRow, { readonly kind: "live"; readonly location: "local" }>;

const NO_WORK: AgentWorkEntry = { delegations: [] };

const waitingWorkersKey = memoByRefs(
  (
    agent: Agent,
    links: ReadonlyArray<DelegationLink>,
    work: AgentWorkEntry,
    threads: ReadonlyArray<Thread>,
    agents: ReadonlyArray<Agent>,
  ): string => {
    const agentsByThread = agentsByPrimaryThread(agents);
    return findWorkersNeedingYou(agent, [...links, ...work.delegations], threadIndex(threads))
      .map((worker) => agentsByThread.get(worker.childThreadId)?.name ?? crewKeyLabel(worker))
      .join(WORKER_SEPARATOR);
  },
);

// Keyed on the slices it reads, so a streamed delta, which only touches thread details, costs
// each row a few lookups instead of rebuilding its worker list.
const selectWaitingWorkers = (state: WorkspaceState, agent: Agent): string =>
  waitingWorkersKey(
    agent,
    state.delegationLinks,
    state.agentWork[agent.id] ?? NO_WORK,
    state.threads,
    state.agents,
  );

interface AgentRowActions {
  readonly open: (agent: Agent) => void;
  readonly prefetch: (agent: Agent) => void;
  readonly markMenuRow: (row: HTMLElement) => void;
  readonly menuRow: () => HTMLElement | null;
  readonly openProfile: (agent: Agent, opener: HTMLElement | null) => void;
  readonly requestRemove: (agent: Agent) => void;
  readonly openWorkers: (agent: Agent) => void;
}

interface AgentRowProps {
  readonly agent: Agent;
  readonly isCurrent: boolean;
  readonly isFiltered: boolean;
  readonly actions: AgentRowActions;
}

const AgentRow = memo(function AgentRow({ agent, isCurrent, isFiltered, actions }: AgentRowProps) {
  const thread = useWorkspaceSelector((s) => threadIndex(s.threads).get(agent.primaryThreadId));
  const delegations = useWorkspaceSelector((s) => s.agentWork[agent.id]?.delegations);
  const waitingKey = useWorkspaceSelector((s) => selectWaitingWorkers(s, agent));
  const waitingWorkers = waitingKey === "" ? [] : waitingKey.split(WORKER_SEPARATOR);
  const status = resolveAgentActivityStatus(agent, thread, delegations, waitingWorkers.length);
  const isSelected = isCurrent || isFiltered;

  return (
    <li>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={
            <button
              type="button"
              tabIndex={0}
              data-agent-row={agent.id}
              aria-current={isSelected ? "page" : undefined}
              onClick={() => actions.open(agent)}
              onContextMenu={(event) => actions.markMenuRow(event.currentTarget)}
              onMouseEnter={() => actions.prefetch(agent)}
              onFocus={() => actions.prefetch(agent)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-row p-2 text-left outline-none focus-visible:shadow-(--shadow-focus)",
                isFiltered && !isCurrent ? "bg-fg/7" : sidebarRowSurface(isCurrent),
              )}
            />
          }
        >
          <AgentRowContent
            agent={agent}
            status={status}
            thread={thread}
            workersNeedingYou={waitingWorkers}
          />
        </ContextMenu.Trigger>
        <AgentContextMenuContent
          agent={agent}
          opener={actions.menuRow}
          handlers={{
            onOpenProfile: (opener) => actions.openProfile(agent, opener),
            onRequestRemove: () => actions.requestRemove(agent),
            onOpenWorkers: () => actions.openWorkers(agent),
          }}
        />
      </ContextMenu.Root>
    </li>
  );
});

interface AgentListProps {
  readonly filterProjectId: ProjectId | null;
  readonly onFilterChange: (projectId: ProjectId | null) => void;
  readonly onCreateAgent: (() => void) | undefined;
}

export function AgentList({ filterProjectId, onFilterChange, onCreateAgent }: AgentListProps) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const loading = useWorkspaceSelector((s) => s.loading);
  const { deleteAgent, loadAgentDetail } = useWorkspaceActions();
  const navigate = useNavigate();

  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [sort, setSort] = useState<AgentSort>("recent");
  const [profileAgent, setProfileAgent] = useState<Agent | null>(null);
  const profileFocus = useOpenerReturnFocus();
  const menuRowRef = useRef<HTMLElement | null>(null);
  const [removing, setRemoving] = useState<Agent | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const newBotRef = useRef<HTMLButtonElement | null>(null);
  const removalFocus = useRemovalFocus();
  const [workersAgent, setWorkersAgent] = useState<Agent | null>(null);
  const [workersOpen, setWorkersOpen] = useState(false);

  useEffect(() => preloadWhenIdle(LazyAgentWorkersModal), []);

  const prefetchAgent = (agent: Agent) => {
    void loadAgentDetail(agent.id).catch(() => undefined);
  };

  const openProfile = (agent: Agent, opener: HTMLElement | null) => {
    prefetchAgent(agent);
    profileFocus.rememberOpener(opener);
    setProfileAgent(agent);
  };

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
    ...(onCreateAgent
      ? ([
          { kind: "separator" },
          { kind: "action", label: "New agent", onSelect: onCreateAgent },
        ] as const)
      : []),
    ...(filterProjectId === null ? [] : [clearFilter]),
  ];

  const rowActions: AgentRowActions = {
    open: (agent) => void navigate({ to: "/bots/$agentId", params: { agentId: agent.id } }),
    prefetch: prefetchAgent,
    markMenuRow: (row) => {
      menuRowRef.current = row;
    },
    menuRow: () => menuRowRef.current,
    openProfile,
    requestRemove: setRemoving,
    openWorkers: (agent) => {
      setWorkersAgent(agent);
      setWorkersOpen(true);
    },
  };

  const { local } = useFleet();
  const { rows: unifiedRows } = useUnifiedAgents();
  const rows: ReadonlyArray<SidebarAgentRow> =
    local === null
      ? agents.map((agent) => ({ kind: "local" as const, agent }))
      : unifiedRows.flatMap((row): ReadonlyArray<SidebarAgentRow> =>
          row.kind === "live" && row.location === "local"
            ? [{ kind: "local", agent: row.agent }]
            : [row],
        );
  const orderedAgents = orderAgents(rows, sort);
  const pinnedCount = orderedAgents.reduce((count, row) => count + (row.agent.pinned ? 1 : 0), 0);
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
  const showSkeleton = loading && rows.length === 0 && skeletonCount > 0;

  const liveProfileAgent =
    profileAgent === null
      ? null
      : (agents.find((candidate) => candidate.id === profileAgent.id) ?? null);

  return (
    <section aria-labelledby="agents-heading">
      {onCreateAgent ? (
        <SectionHeader
          id="agents-heading"
          title="Agents"
          addLabel="New agent"
          onAdd={onCreateAgent}
          addRef={newBotRef}
          menu={menu}
        />
      ) : (
        <h2
          id="agents-heading"
          className="flex h-8 items-center pl-2 text-button font-medium text-fg"
        >
          Agents
        </h2>
      )}

      {showSkeleton ? (
        <Skeleton loading label="Loading agents">
          <SidebarAgentListSkeleton count={skeletonCount} />
        </Skeleton>
      ) : rows.length === 0 && !loading && onCreateAgent ? (
        <SidebarEmptyState
          mark={<BotIdenticon avatar={EMPTY_BOT_AVATAR} size="md" mood="sleeping" />}
          title="No agents yet"
          action="Create an agent"
          onAction={onCreateAgent}
        />
      ) : (
        <ul ref={listRef} className="mt-0.5 flex flex-col gap-px">
          {orderedAgents.map((row) =>
            row.kind === "local" ? (
              <AgentRow
                key={row.agent.id}
                agent={row.agent}
                isCurrent={pathname === `/bots/${row.agent.id}`}
                isFiltered={filterProjectId === row.agent.projectId}
                actions={rowActions}
              />
            ) : (
              <FleetAgentRow key={row.agent.id} row={row} />
            ),
          )}
        </ul>
      )}

      <LazyMount when={liveProfileAgent !== null} onDismiss={() => setProfileAgent(null)}>
        <LazyAgentProfileDialog
          agent={liveProfileAgent}
          open={liveProfileAgent !== null}
          onOpenChange={(next) => !next && setProfileAgent(null)}
          onRequestRemove={
            liveProfileAgent === null ? undefined : () => setRemoving(liveProfileAgent)
          }
          returnFocus={profileFocus.returnFocus}
        />
      </LazyMount>

      {workersAgent !== null && (
        <LazyMount when={workersOpen} onDismiss={() => setWorkersOpen(false)}>
          <LazyAgentWorkersModal
            agent={workersAgent}
            open={workersOpen && agents.some((candidate) => candidate.id === workersAgent.id)}
            onOpenChange={setWorkersOpen}
          />
        </LazyMount>
      )}

      <LazyMount when={removing !== null} onDismiss={() => setRemoving(null)}>
        <LazyConfirmDialog
          open={removing !== null}
          onOpenChange={(next) => !next && setRemoving(null)}
          title={`Remove ${removing?.name ?? "Agent"}?`}
          description={REMOVE_AGENT_DESCRIPTION}
          confirmLabel="Remove agent"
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
      </LazyMount>
    </section>
  );
}
