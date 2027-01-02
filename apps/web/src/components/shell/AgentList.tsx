import type { Agent, CloudAgent, Thread } from "@scuttle/contracts";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import type { ProjectId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { REMOVE_AGENT_DESCRIPTION } from "@/components/agents/removeAgentCopy.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { SidebarAgentListSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { ROW_LIST } from "@/components/captains/primitives/index.ts";
import { isFiltering, matchesFilters } from "@/components/captains/sidebar/sidebarModel.ts";
import type { SidebarAgentsView } from "@/components/captains/sidebar/SidebarView.tsx";
import { type AgentActivityStatus, resolveAgentActivityStatus } from "@/lib/agentStatus.ts";
import { startAgentRemoval, useGoneAgentIds } from "@/lib/agentRemovals.ts";
import { compareIsoDesc } from "@/lib/collections.ts";
import { focusIsLost } from "@/lib/editorReturnFocus.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { toggleAgentHidden, useHiddenAgentIds } from "@/lib/hiddenAgents.ts";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { focusFirstAvailable, removalNeighbors, useRemovalFocus } from "@/lib/removalFocus.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { useUnifiedAgents, type UnifiedAgentRow } from "@/lib/useFleetThreads.ts";
import { useWorkspaceActions, useWorkspaceSelector, WorkspaceBoundary } from "@/lib/workspace.tsx";
import { AgentRow, type AgentRowActions, agentStatusIn, type LiveAgentRow } from "./AgentRow.tsx";
import { CloudAgentRenameDialog } from "./CloudAgentRenameDialog.tsx";
import { HiddenAgents } from "./HiddenAgents.tsx";
import {
  LazyAgentProfileDialog,
  LazyAgentWorkersModal,
  LazyConfirmDialog,
  LazyMoveEnvironmentDialog,
} from "./lazyDialogs.ts";
import { cloudAgentStatus } from "./SidebarAgentRow.tsx";
import { SidebarEmptyState } from "./SidebarEmptyState.tsx";
import { SidebarSection } from "./SidebarSection.tsx";

export type AgentSort = "recent" | "name";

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

/** Orchestrators work across every project, so a project filter keeps them. */
const isInProject = (row: UnifiedAgentRow, projectId: ProjectId | null) =>
  projectId === null ||
  (row.kind === "live" && (row.agent.kind === "orchestrator" || row.agent.projectId === projectId));

interface AgentListProps {
  readonly filterProjectId: ProjectId | null;
  readonly onCreateAgent: (() => void) | undefined;
  /** Draws only the rows, to sit under the Captains. */
  readonly captains?: SidebarAgentsView;
}

export function AgentList({ filterProjectId, onCreateAgent, captains }: AgentListProps) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const localThreads = useWorkspaceSelector((s) => s.threads);
  const workspaceLoading = useWorkspaceSelector((s) => s.loading);
  const workspaceActions = useWorkspaceActions();
  const { local, cloud, hasMultipleEnvironments } = useFleet();
  const unified = useUnifiedAgents();
  const goneIds = useGoneAgentIds();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [profileRow, setProfileRow] = useState<LiveAgentRow | null>(null);
  const profileFocus = useOpenerReturnFocus();
  const menuRowRef = useRef<HTMLElement | null>(null);
  const [removing, setRemoving] = useState<UnifiedAgentRow | null>(null);
  const [renamingCloud, setRenamingCloud] = useState<CloudAgent | null>(null);
  const [movingRow, setMovingRow] = useState<UnifiedAgentRow | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const ownAddRef = useRef<HTMLButtonElement | null>(null);
  const newBotRef = captains?.addRef ?? ownAddRef;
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
  const agentThread = (row: LiveAgentRow): Thread | undefined =>
    row.location === "local"
      ? localThreads.find((thread) => thread.id === row.agent.primaryThreadId)
      : row.controller.store
          .getState()
          .threads.find((thread) => thread.id === row.agent.primaryThreadId);

  const statusOf = (row: UnifiedAgentRow): AgentActivityStatus => {
    if (row.kind === "cloud") return cloudAgentStatus(row.agent);
    return row.controller === null
      ? resolveAgentActivityStatus(agentThread(row), 0, 0)
      : agentStatusIn(row.controller.store.getState(), row.agent);
  };

  const inCaptains = captains !== undefined;
  const isListed = (row: UnifiedAgentRow) => {
    if (captains === undefined) return true;
    const { excluded, filters } = captains;
    if (excluded.has(row.agent.id) || excluded.has(row.agent.primaryThreadId)) return false;
    if (!isFiltering(filters)) return true;
    const status = statusOf(row);
    const thread = row.kind === "live" ? agentThread(row) : undefined;
    return matchesFilters(
      {
        needsYou: status.kind === "needs-input" ? status.needsYou : 0,
        working: status.kind === "working",
        unread: thread?.unreadAt !== undefined,
      },
      thread,
      filters,
    );
  };
  const orderedRows = orderAgents(
    fallbackLocalRows.filter(
      (row) => !goneIds.has(row.agent.id) && isInProject(row, filterProjectId) && isListed(row),
    ),
    "recent",
  );
  const hiddenIds = useHiddenAgentIds();
  const shownRows = orderedRows.filter(({ agent }) => !hiddenIds.has(agent.id));
  const hiddenRows = orderedRows.filter(({ agent }) => hiddenIds.has(agent.id));
  const pinnedCount = shownRows.reduce((count, row) => count + (row.agent.pinned ? 1 : 0), 0);
  const unpinnedCount = shownRows.length - pinnedCount;
  const [skeletonHints] = useState(readSidebarSkeletonHints);

  useEffect(() => {
    if (loading || filterProjectId !== null || inCaptains) return;
    patchSidebarSkeletonHints({ pinnedAgents: pinnedCount, unpinnedAgents: unpinnedCount });
  }, [loading, filterProjectId, inCaptains, pinnedCount, unpinnedCount]);

  const skeletonCount = skeletonHints.pinnedAgents + skeletonHints.unpinnedAgents;
  const showSkeleton = loading && orderedRows.length === 0 && skeletonCount > 0;

  const actionsOf = (row: LiveAgentRow) =>
    row.location === "remote" ? row.controller.actions : workspaceActions;

  const neighborsOf = (row: UnifiedAgentRow) =>
    removalNeighbors(
      [...(sectionRef.current?.querySelectorAll<HTMLElement>("[data-agent-row]") ?? [])],
      (element) => element.dataset.agentRow === row.agent.id,
    );

  const deleteRow = async (row: UnifiedAgentRow) => {
    if (row.kind === "live") return actionsOf(row).deleteAgent(row.agent.id);
    if (cloud === null) throw new Error("Sign in to Scuttle Connect to remove this agent.");
    await cloud.deleteCloudAgent(row.agent.id);
  };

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

  const rowActions: AgentRowActions = {
    open: (row) => void navigate({ to: "/bots/$agentId", params: { agentId: row.agent.id } }),
    prefetch: prefetchAgent,
    markMenuRow: (row) => {
      menuRowRef.current = row;
    },
    menuRow: () => menuRowRef.current,
    openProfile,
    requestRemove: setRemoving,
    toggleHidden: (row) => {
      const neighbors = neighborsOf(row);
      toggleAgentHidden(row.agent.id);
      requestAnimationFrame(() => {
        if (focusIsLost()) focusFirstAvailable([...neighbors, newBotRef.current]);
      });
    },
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

  const isWaiting = (row: UnifiedAgentRow) =>
    row.kind === "live" && agentThread(row)?.status.kind === "needs-input";

  const renderRow = (row: UnifiedAgentRow) => (
    <AgentRow
      key={`${row.kind}:${row.agent.id}`}
      row={row}
      isCurrent={pathname === `/bots/${row.agent.id}`}
      showHost={hasMultipleEnvironments}
      density={captains?.density}
      actions={rowActions}
    />
  );
  const hiddenList = (
    <HiddenAgents
      count={hiddenRows.length}
      needsYou={hiddenRows.some((row) => row.agent.needsAttention || isWaiting(row))}
    >
      {hiddenRows.map(renderRow)}
    </HiddenAgents>
  );

  return (
    <>
      {inCaptains ? (
        <section ref={sectionRef} className={ROW_LIST}>
          <ul className={ROW_LIST}>{shownRows.map(renderRow)}</ul>
          {hiddenList}
        </section>
      ) : (
        <SidebarSection
          id="agents"
          title="Agents"
          sectionRef={sectionRef}
          add={onCreateAgent && { label: "New agent", onAdd: onCreateAgent, buttonRef: newBotRef }}
        >
          {showSkeleton ? (
            <Skeleton loading label="Loading agents">
              <SidebarAgentListSkeleton count={skeletonCount} />
            </Skeleton>
          ) : orderedRows.length === 0 && !loading && filterProjectId !== null ? (
            <p className="py-1.5 pr-2.5 pl-9 text-label text-fg-muted">
              No agents in this project.
            </p>
          ) : orderedRows.length === 0 && !loading && onCreateAgent ? (
            <SidebarEmptyState
              mark={<BotIdenticon avatar={EMPTY_BOT_AVATAR} size="row" mood="sleeping" />}
              action="Create an agent"
              onAction={onCreateAgent}
            />
          ) : (
            <ul className={ROW_LIST}>{shownRows.map(renderRow)}</ul>
          )}
          {hiddenList}
        </SidebarSection>
      )}

      {liveProfileAgent !== null && profileRow !== null && (
        <LazyMount when={profileRow !== null} onDismiss={() => setProfileRow(null)}>
          {profileRow.location === "remote" ? (
            <WorkspaceBoundary controller={profileRow.controller}>
              <LazyAgentProfileDialog
                agent={liveProfileAgent}
                open={profileRow !== null}
                onOpenChange={(next) => !next && setProfileRow(null)}
                onRequestRemove={() => rowActions.requestRemove(profileRow)}
                returnFocus={profileFocus.returnFocus}
              />
            </WorkspaceBoundary>
          ) : (
            <LazyAgentProfileDialog
              agent={liveProfileAgent}
              open={profileRow !== null}
              onOpenChange={(next) => !next && setProfileRow(null)}
              onRequestRemove={() => rowActions.requestRemove(profileRow)}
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
          onConfirm={() => {
            const row = removing;
            if (row === null) return;
            const neighbors = neighborsOf(row);
            void startAgentRemoval({
              id: row.agent.id,
              name: row.agent.name,
              run: () => deleteRow(row),
            });
            removalFocus.afterRemoval([...neighbors, () => newBotRef.current]);
            if (pathname === `/bots/${row.agent.id}`) void navigate({ to: "/" });
          }}
        />
      </LazyMount>
    </>
  );
}
