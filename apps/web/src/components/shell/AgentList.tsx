import { Plus as PlusIcon } from "@mynaui/icons-react";
import type { Agent, CloudAgent, Thread } from "@scuttle/contracts";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import type { ProjectId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { REMOVE_AGENT_DESCRIPTION } from "@/components/agents/removeAgentCopy.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { SidebarAgentListSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { compareIsoDesc } from "@/lib/collections.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { removalNeighbors, useRemovalFocus } from "@/lib/removalFocus.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { useUnifiedAgents, type UnifiedAgentRow } from "@/lib/useFleetThreads.ts";
import { useWorkspaceActions, useWorkspaceSelector, WorkspaceBoundary } from "@/lib/workspace.tsx";
import { AgentRow, type AgentRowActions, type LiveAgentRow } from "./AgentRow.tsx";
import { CloudAgentRenameDialog } from "./CloudAgentRenameDialog.tsx";
import {
  LazyAgentProfileDialog,
  LazyAgentWorkersModal,
  LazyConfirmDialog,
  LazyMoveEnvironmentDialog,
} from "./lazyDialogs.ts";
import { SectionHeader, type SectionMenuEntry } from "./SectionHeader.tsx";
import { SidebarEmptyState } from "./SidebarEmptyState.tsx";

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

const EMPTY_BOT_AVATAR: BotAvatar = { shape: "orb", color: "gray" };

interface AgentListProps {
  readonly filterProjectId: ProjectId | null;
  readonly onFilterChange: (projectId: ProjectId | null) => void;
  readonly onCreateAgent: (() => void) | undefined;
}

export function AgentList({ filterProjectId, onFilterChange, onCreateAgent }: AgentListProps) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const localThreads = useWorkspaceSelector((s) => s.threads);
  const workspaceLoading = useWorkspaceSelector((s) => s.loading);
  const workspaceActions = useWorkspaceActions();
  const { local, cloud, hasMultipleEnvironments } = useFleet();
  const unified = useUnifiedAgents();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [sort, setSort] = useState<AgentSort>("recent");
  const [profileRow, setProfileRow] = useState<LiveAgentRow | null>(null);
  const profileFocus = useOpenerReturnFocus();
  const menuRowRef = useRef<HTMLElement | null>(null);
  const [removing, setRemoving] = useState<UnifiedAgentRow | null>(null);
  const [renamingCloud, setRenamingCloud] = useState<CloudAgent | null>(null);
  const [movingRow, setMovingRow] = useState<UnifiedAgentRow | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const listRef = useRef<HTMLUListElement | null>(null);
  const newBotRef = useRef<HTMLButtonElement | null>(null);
  const removalFocus = useRemovalFocus();
  const [workersRow, setWorkersRow] = useState<LiveAgentRow | null>(null);
  const [workersOpen, setWorkersOpen] = useState(false);

  useEffect(() => preloadWhenIdle(LazyAgentWorkersModal, LazyMoveEnvironmentDialog), []);

  const loading = unified.loading || workspaceLoading;
  const fallbackLocalRows: ReadonlyArray<UnifiedAgentRow> =
    local === null && unified.rows.length === 0
      ? agents.map((agent) => ({
          kind: "live" as const,
          location: "local" as const,
          agent,
          controller: null,
          environment: null,
          hostName: null,
          online: true as const,
        }))
      : unified.rows;
  const orderedRows = orderAgents(fallbackLocalRows, sort);
  const pinnedCount = orderedRows.reduce((count, row) => count + (row.agent.pinned ? 1 : 0), 0);
  const unpinnedCount = orderedRows.length - pinnedCount;
  const [skeletonHints] = useState(readSidebarSkeletonHints);

  useEffect(() => {
    if (loading) return;
    patchSidebarSkeletonHints({ pinnedAgents: pinnedCount, unpinnedAgents: unpinnedCount });
  }, [loading, pinnedCount, unpinnedCount]);

  const skeletonCount = skeletonHints.pinnedAgents + skeletonHints.unpinnedAgents;
  const showSkeleton = loading && orderedRows.length === 0 && skeletonCount > 0;

  const actionsOf = (row: LiveAgentRow) =>
    row.location === "remote" ? row.controller.actions : workspaceActions;

  const prefetchAgent = (row: UnifiedAgentRow) => {
    if (row.kind === "cloud") return;
    void actionsOf(row)
      .loadAgentDetail(row.agent.id)
      .catch(() => undefined);
  };

  const openProfile = (row: LiveAgentRow, opener: HTMLElement | null) => {
    prefetchAgent(row);
    profileFocus.rememberOpener(opener);
    setProfileRow(row);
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
    open: (row) => void navigate({ to: "/bots/$agentId", params: { agentId: row.agent.id } }),
    prefetch: prefetchAgent,
    markMenuRow: (row) => {
      menuRowRef.current = row;
    },
    menuRow: () => menuRowRef.current,
    openProfile,
    requestRemove: setRemoving,
    openWorkers: (row) => {
      setWorkersRow(row);
      setWorkersOpen(true);
    },
    togglePin: (row) => {
      void cloud
        ?.updateCloudAgent(row.agent.id, { pinned: !row.agent.pinned })
        .catch(() => undefined);
    },
    renameCloud: setRenamingCloud,
    clearAttention: (row) => {
      void cloud?.updateCloudAgent(row.agent.id, { needsAttention: false }).catch(() => undefined);
    },
    moveEnvironment: (row) => {
      setMovingRow(row);
      setMoveOpen(true);
    },
  };

  const liveProfileAgent =
    profileRow === null
      ? null
      : profileRow.location === "local"
        ? (agents.find((candidate) => candidate.id === profileRow.agent.id) ?? null)
        : profileRow.agent;

  const agentThread = (row: LiveAgentRow): Thread | undefined =>
    row.location === "local"
      ? localThreads.find((thread) => thread.id === row.agent.primaryThreadId)
      : row.controller.store
          .getState()
          .threads.find((thread) => thread.id === row.agent.primaryThreadId);

  const moveSubject = (() => {
    if (movingRow === null) return null;
    if (movingRow.kind === "cloud") return { kind: "cloud-agent", agent: movingRow.agent } as const;
    const thread = agentThread(movingRow);
    if (thread === undefined) return null;
    return {
      kind: "bot",
      agent: movingRow.agent,
      thread,
      environmentId: movingRow.environment?.id ?? null,
    } as const;
  })();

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
          className="flex h-7 items-center pl-2 text-meta font-medium text-fg-muted"
        >
          Agents
        </h2>
      )}

      {showSkeleton ? (
        <Skeleton loading label="Loading agents">
          <SidebarAgentListSkeleton count={skeletonCount} />
        </Skeleton>
      ) : orderedRows.length === 0 && !loading && onCreateAgent ? (
        <SidebarEmptyState
          mark={<BotIdenticon avatar={EMPTY_BOT_AVATAR} size="md" mood="sleeping" />}
          title="No agents yet"
          action="Create an agent"
          onAction={onCreateAgent}
        />
      ) : (
        <>
          <ul ref={listRef} className="mt-0.5 flex flex-col gap-px">
            {orderedRows.map((row) => (
              <AgentRow
                key={`${row.kind}:${row.agent.id}`}
                row={row}
                isCurrent={pathname === `/bots/${row.agent.id}`}
                isFiltered={
                  row.kind === "live" && filterProjectId !== null
                    ? filterProjectId === row.agent.projectId
                    : false
                }
                showHost={hasMultipleEnvironments}
                actions={rowActions}
              />
            ))}
          </ul>
          {onCreateAgent !== undefined && orderedRows.length > 0 && (
            <button
              type="button"
              tabIndex={0}
              onClick={onCreateAgent}
              className="mt-0.5 flex h-[1.875rem] w-full items-center gap-2 rounded-row px-2 text-left text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus"
            >
              <Icon icon={PlusIcon} className="size-[0.9375rem] shrink-0" />
              <span>New agent</span>
            </button>
          )}
        </>
      )}

      {liveProfileAgent !== null && profileRow !== null && (
        <LazyMount when={profileRow !== null} onDismiss={() => setProfileRow(null)}>
          {profileRow.location === "remote" ? (
            <WorkspaceBoundary controller={profileRow.controller}>
              <LazyAgentProfileDialog
                agent={liveProfileAgent}
                open={profileRow !== null}
                onOpenChange={(next) => !next && setProfileRow(null)}
                onRequestRemove={() => setRemoving(profileRow)}
                returnFocus={profileFocus.returnFocus}
              />
            </WorkspaceBoundary>
          ) : (
            <LazyAgentProfileDialog
              agent={liveProfileAgent}
              open={profileRow !== null}
              onOpenChange={(next) => !next && setProfileRow(null)}
              onRequestRemove={() => setRemoving(profileRow)}
              returnFocus={profileFocus.returnFocus}
            />
          )}
        </LazyMount>
      )}

      {workersRow !== null && (
        <LazyMount when={workersOpen} onDismiss={() => setWorkersOpen(false)}>
          {workersRow.location === "remote" ? (
            <WorkspaceBoundary controller={workersRow.controller}>
              <LazyAgentWorkersModal
                agent={workersRow.agent}
                open={workersOpen}
                onOpenChange={setWorkersOpen}
              />
            </WorkspaceBoundary>
          ) : (
            <LazyAgentWorkersModal
              agent={workersRow.agent}
              open={workersOpen && agents.some((candidate) => candidate.id === workersRow.agent.id)}
              onOpenChange={setWorkersOpen}
            />
          )}
        </LazyMount>
      )}

      {movingRow !== null && moveSubject !== null && (
        <LazyMount when={moveOpen} onDismiss={() => setMoveOpen(false)}>
          <LazyMoveEnvironmentDialog
            subject={moveSubject}
            open={moveOpen}
            onOpenChange={setMoveOpen}
          />
        </LazyMount>
      )}

      <CloudAgentRenameDialog
        agent={renamingCloud}
        onOpenChange={(open) => !open && setRenamingCloud(null)}
        onRename={(agent, name) => cloud?.updateCloudAgent(agent.id, { name })}
      />

      <LazyMount when={removing !== null} onDismiss={() => setRemoving(null)}>
        <LazyConfirmDialog
          open={removing !== null}
          onOpenChange={(next) => !next && setRemoving(null)}
          title={`Remove ${removing?.agent.name ?? "Agent"}?`}
          description={REMOVE_AGENT_DESCRIPTION}
          confirmLabel="Remove agent"
          returnFocus={removalFocus.returnFocus}
          onConfirm={async () => {
            const row = removing;
            if (row === null) return;
            const rows = [
              ...(listRef.current?.querySelectorAll<HTMLElement>("[data-agent-row]") ?? []),
            ];
            const neighbors = removalNeighbors(
              rows,
              (element) => element.dataset.agentRow === row.agent.id,
            );
            if (row.kind === "cloud") {
              if (cloud === null) return;
              await cloud.deleteCloudAgent(row.agent.id);
            } else if (row.location === "remote") {
              await row.controller.actions.deleteAgent(row.agent.id);
            } else {
              await workspaceActions.deleteAgent(row.agent.id);
            }
            removalFocus.afterRemoval([...neighbors, newBotRef.current]);
            if (row.kind === "live" && filterProjectId === row.agent.projectId) {
              onFilterChange(null);
            }
            if (pathname === `/bots/${row.agent.id}`) void navigate({ to: "/" });
          }}
        />
      </LazyMount>
    </section>
  );
}
