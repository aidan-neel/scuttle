import { Link } from "@tanstack/react-router";
import { useAutomations } from "@/components/agents/automations/useAutomations.ts";
import { ContextMenu } from "@base-ui/react/context-menu";
import {
  ClockCircle,
  ArrowLeftRight as ArrowLeftRightIcon,
  Eye as EyeIcon,
  EyeOff as EyeOffIcon,
  MapPinOff as MapPinOffIcon,
  Pencil as PencilIcon,
  Pin as PinIcon,
  QuestionCircle as QuestionCircleIcon,
  TrashTwo as TrashTwoIcon,
} from "@mynaui/icons-react";
import type {
  Agent,
  AgentDelegation,
  CloudAgent,
  DelegationLink,
  Thread,
} from "@scuttle/contracts";
import { CaptainRow } from "@/components/captains/sidebar/CaptainSection.tsx";
import { CaptainMenuItems } from "@/components/captains/sidebar/RowMenu.tsx";
import { SidebarContext } from "@/components/captains/sidebar/sidebarContext.ts";
import { use, memo, type MouseEvent, useSyncExternalStore } from "react";
import { AgentContextMenuContent } from "@/components/agents/AgentActionsMenu.tsx";
import { crewKeyLabel } from "@/components/agents/crewModel.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { ContextMenuItem, ContextMenuPopup, ContextMenuSeparator } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import {
  type AgentActivityStatus,
  countWorkingWorkers,
  findWorkersNeedingYou,
  resolveAgentActivityStatus,
} from "@/lib/agentStatus.ts";
import { useHiddenAgentIds } from "@/lib/hiddenAgents.ts";
import { memoByRefs } from "@/lib/refMemo.ts";
import type { UnifiedAgentRow } from "@/lib/useFleetThreads.ts";
import { cn } from "@/lib/utils";
import type { SidebarPrefs } from "@/components/captains/sidebar/sidebarPrefs.ts";
import { LOCAL } from "@/lib/workspaceScope.ts";
import { useWorkspaceSelector, WorkspaceBoundary, type WorkspaceState } from "@/lib/workspace.tsx";
import { AgentRowContent, AgentRowSummary } from "./AgentRowContent.tsx";
import { AgentViewButton } from "./AgentViewButton.tsx";
import { useAgentViews, watchedThreadsKey } from "./agentViews.ts";
import { SidebarAgentRow, sidebarViewOffset } from "./SidebarAgentRow.tsx";
import { sidebarRowSurface } from "./sidebarRow.ts";

export type LiveAgentRow = Extract<UnifiedAgentRow, { readonly kind: "live" }>;
export type CloudAgentRowData = Extract<UnifiedAgentRow, { readonly kind: "cloud" }>;

const threadIndex = memoByRefs(
  (threads: ReadonlyArray<Thread>): ReadonlyMap<string, Thread> =>
    new Map(threads.map((thread) => [thread.id, thread])),
);

const agentsByPrimaryThread = memoByRefs(
  (agents: ReadonlyArray<Agent>): ReadonlyMap<string, Agent> =>
    new Map(agents.map((agent) => [agent.primaryThreadId, agent])),
);

const NO_LINKS: ReadonlyArray<DelegationLink> = [];

const linksByParent = memoByRefs((links: ReadonlyArray<DelegationLink>) => {
  const byParent = new Map<string, DelegationLink[]>();
  for (const link of links) {
    const siblings = byParent.get(link.parentThreadId);
    if (siblings === undefined) byParent.set(link.parentThreadId, [link]);
    else siblings.push(link);
  }
  return byParent;
});

const ownLinks = (state: WorkspaceState, agent: Agent): ReadonlyArray<DelegationLink> =>
  linksByParent(state.delegationLinks).get(agent.primaryThreadId) ?? NO_LINKS;

const WORKER_SEPARATOR = "\n";
type AgentWorkEntry = { readonly delegations: ReadonlyArray<AgentDelegation> };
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

const workingCount = memoByRefs(
  (
    agent: Agent,
    workers: ReadonlyArray<AgentDelegation | DelegationLink>,
    threads: ReadonlyArray<Thread>,
  ): number => countWorkingWorkers(agent, workers, threadIndex(threads)),
);

const watchedKeyOf = memoByRefs(
  (
    agent: Agent,
    links: ReadonlyArray<DelegationLink>,
    threads: ReadonlyArray<Thread>,
    agents: ReadonlyArray<Agent>,
  ): string => watchedThreadsKey(agent, links, threadIndex(threads), agentsByPrimaryThread(agents)),
);

const selectWorkingCount = (state: WorkspaceState, agent: Agent) => {
  const workers = state.agentWork[agent.id]?.delegations ?? ownLinks(state, agent);
  return workingCount(agent, workers, state.threads);
};

const selectWaitingWorkers = (state: WorkspaceState, agent: Agent): string =>
  waitingWorkersKey(
    agent,
    ownLinks(state, agent),
    state.agentWork[agent.id] ?? NO_WORK,
    state.threads,
    state.agents,
  );

const selectWatchedKey = (state: WorkspaceState, agent: Agent): string =>
  watchedKeyOf(agent, ownLinks(state, agent), state.threads, state.agents);

/** What an agent and its workers are doing, read from one machine's state. */
export const agentStatusIn = (state: WorkspaceState, agent: Agent): AgentActivityStatus =>
  resolveAgentActivityStatus(
    threadIndex(state.threads).get(agent.primaryThreadId),
    selectWorkingCount(state, agent),
    waitingList(selectWaitingWorkers(state, agent)).length,
  );

const waitingList = (key: string): ReadonlyArray<string> =>
  key === "" ? [] : key.split(WORKER_SEPARATOR);

/** Set when the row is drawn among the Captains. */
type RowDensity = SidebarPrefs["density"];

export interface AgentRowActions {
  readonly open: (row: UnifiedAgentRow) => void;
  readonly prefetch: (row: UnifiedAgentRow) => void;
  readonly markMenuRow: (row: HTMLElement) => void;
  readonly menuRow: () => HTMLElement | null;
  readonly openProfile: (row: LiveAgentRow, opener: HTMLElement | null) => void;
  readonly requestRemove: (row: UnifiedAgentRow) => void;
  readonly toggleHidden: (row: UnifiedAgentRow) => void;
  readonly openWorkers: (row: LiveAgentRow) => void;
  readonly togglePin: (row: CloudAgentRowData) => void;
  readonly renameCloud: (agent: CloudAgent) => void;
  readonly clearAttention: (row: CloudAgentRowData) => void;
  readonly moveEnvironment: (row: UnifiedAgentRow) => void;
}

function CloudAgentMenuContent({
  row,
  actions,
  showMove,
}: {
  readonly row: CloudAgentRowData;
  readonly actions: AgentRowActions;
  readonly showMove: boolean;
}) {
  const { agent } = row;
  const isHidden = useHiddenAgentIds().has(agent.id);

  return (
    <ContextMenuPopup label={`${agent.name} actions`}>
      <ContextMenuItem onClick={() => actions.togglePin(row)}>
        <Icon icon={agent.pinned ? MapPinOffIcon : PinIcon} className="text-fg-muted" />
        {agent.pinned ? "Unpin" : "Pin"}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => actions.renameCloud(agent)}>
        <Icon icon={PencilIcon} className="text-fg-muted" />
        Rename agent…
      </ContextMenuItem>
      {agent.needsAttention && (
        <ContextMenuItem onClick={() => actions.clearAttention(row)}>
          <Icon icon={QuestionCircleIcon} className="text-fg-muted" />
          Clear attention
        </ContextMenuItem>
      )}
      {showMove && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => actions.moveEnvironment(row)}>
            <Icon icon={ArrowLeftRightIcon} className="text-fg-muted" />
            Move to another machine…
          </ContextMenuItem>
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => actions.toggleHidden(row)}>
        <Icon icon={isHidden ? EyeIcon : EyeOffIcon} className="text-fg-muted" />
        {isHidden ? "Show in sidebar" : "Hide from sidebar"}
      </ContextMenuItem>
      <ContextMenuItem danger onClick={() => actions.requestRemove(row)}>
        <Icon icon={TrashTwoIcon} />
        Remove agent
      </ContextMenuItem>
    </ContextMenuPopup>
  );
}

function AgentRowView({
  row,
  status,
  thread,
  workersNeedingYou,
  watchedKey,
  isCurrent,
  showHost,
  density,
  actions,
}: {
  readonly row: UnifiedAgentRow;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly workersNeedingYou: ReadonlyArray<string>;
  readonly watchedKey: string;
  readonly isCurrent: boolean;
  readonly showHost: boolean;
  readonly density: RowDensity | undefined;
  readonly actions: AgentRowActions;
}) {
  const { state } = useAutomations(row.kind === "live" ? row.controller?.target : undefined);
  const tasks =
    row.kind === "live" && state.kind === "loaded"
      ? state.tasks.filter((t) => t.automation?.agentId === row.agent.id)
      : [];
  const task = tasks.find((t) => t.enabled) ?? tasks[0];
  const target = (row.kind === "live" ? row.controller?.target : undefined) ?? LOCAL;
  const views = useAgentViews(watchedKey, target);
  const sidebar = use(SidebarContext);
  const captain =
    row.kind === "live" && row.location === "local"
      ? sidebar?.visibleCaptains.get(row.agent.primaryThreadId)
      : undefined;
  const menu =
    row.kind === "cloud" ? (
      <CloudAgentMenuContent
        row={row}
        actions={actions}
        showMove={showHost && row.agent.isDefault !== true}
      />
    ) : (
      <AgentContextMenuContent
        agent={row.agent}
        opener={actions.menuRow}
        handlers={{
          onOpenProfile: (opener) => actions.openProfile(row, opener),
          onRequestRemove: () => actions.requestRemove(row),
          onToggleHidden: () => actions.toggleHidden(row),
          onOpenWorkers: () => actions.openWorkers(row),
        }}
      >
        {captain && <CaptainMenuItems captain={captain} />}
      </AgentContextMenuContent>
    );
  const contextMenu =
    row.kind === "live" && row.location === "remote" ? (
      <WorkspaceBoundary controller={row.controller}>{menu}</WorkspaceBoundary>
    ) : (
      menu
    );

  const rowProps = {
    "data-agent-row": row.agent.id,
    onContextMenu: (event: MouseEvent<HTMLElement>) => actions.markMenuRow(event.currentTarget),
    onMouseEnter: () => actions.prefetch(row),
    onFocus: () => actions.prefetch(row),
  };

  const Container = captain ? "div" : "li";
  const content = (
    <Container className="relative">
      <ContextMenu.Root>
        <Tooltip
          side="right"
          content={<AgentRowSummary row={row} workersNeedingYou={workersNeedingYou} />}
        >
          {density === undefined ? (
            <ContextMenu.Trigger
              render={
                <button
                  type="button"
                  tabIndex={0}
                  aria-current={isCurrent ? "page" : undefined}
                  onClick={() => actions.open(row)}
                  {...rowProps}
                  className={cn(
                    "flex h-[1.875rem] w-full items-center gap-2 rounded-row pl-2 text-left text-label outline-none focus-visible:shadow-(--shadow-focus)",
                    task ? "pr-8" : "pr-2.5",
                    isCurrent ? "text-fg" : "text-fg-secondary hover:text-fg",
                    sidebarRowSurface(isCurrent),
                  )}
                />
              }
            >
              <AgentRowContent
                row={row}
                status={status}
                thread={thread}
                workersNeedingYou={workersNeedingYou}
                showHost={showHost}
                hasView={views.length > 0}
              />
            </ContextMenu.Trigger>
          ) : (
            <ContextMenu.Trigger
              render={
                <SidebarAgentRow
                  row={row}
                  status={status}
                  thread={thread}
                  showHost={showHost}
                  hasView={views.length > 0}
                  captain={captain}
                  selected={isCurrent}
                  className={cn(density === "compact" ? "h-11" : "h-[3.25rem]", task && "pr-8")}
                  {...rowProps}
                />
              }
            />
          )}
        </Tooltip>
        {contextMenu}
      </ContextMenu.Root>
      <AgentViewButton
        views={views}
        target={target}
        agentName={row.agent.name}
        className={
          density === undefined
            ? task
              ? "right-13.5"
              : "right-8"
            : sidebarViewOffset(status, task !== undefined)
        }
      />
      {task && (
        <Link
          to="/automations"
          tabIndex={0}
          search={{ automation: task.id, agent: row.agent.id }}
          aria-label={"Open automation for " + row.agent.name}
          className="absolute top-1/2 right-1.25 grid size-6 -translate-y-1/2 place-items-center rounded-control text-fg-muted outline-none hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
        >
          <Icon icon={ClockCircle} className="size-3.5" />
        </Link>
      )}
    </Container>
  );
  return captain ? <CaptainRow captain={captain}>{content}</CaptainRow> : content;
}

export const AgentRow = memo(function AgentRow({
  row,
  isCurrent,
  showHost,
  density,
  actions,
}: {
  readonly row: UnifiedAgentRow;
  readonly isCurrent: boolean;
  readonly showHost: boolean;
  readonly density: RowDensity | undefined;
  readonly actions: AgentRowActions;
}) {
  if (row.kind === "cloud") {
    return (
      <AgentRowView
        row={row}
        status={{ kind: "idle" }}
        thread={undefined}
        workersNeedingYou={[]}
        watchedKey=""
        isCurrent={isCurrent}
        showHost={showHost}
        density={density}
        actions={actions}
      />
    );
  }

  return row.location === "remote" ? (
    <RemoteAgentRow
      row={row}
      isCurrent={isCurrent}
      showHost={showHost}
      density={density}
      actions={actions}
    />
  ) : (
    <LocalAgentRow
      row={row}
      isCurrent={isCurrent}
      showHost={showHost}
      density={density}
      actions={actions}
    />
  );
});

function LocalAgentRow({
  row,
  isCurrent,
  showHost,
  density,
  actions,
}: {
  readonly row: LiveAgentRow;
  readonly isCurrent: boolean;
  readonly showHost: boolean;
  readonly density: RowDensity | undefined;
  readonly actions: AgentRowActions;
}) {
  const agent = row.agent;
  const thread = useWorkspaceSelector((s) => threadIndex(s.threads).get(agent.primaryThreadId));
  const working = useWorkspaceSelector((s) => selectWorkingCount(s, agent));
  const waitingKey = useWorkspaceSelector((s) => selectWaitingWorkers(s, agent));
  const watchedKey = useWorkspaceSelector((s) => selectWatchedKey(s, agent));
  const waitingWorkers = waitingList(waitingKey);
  const status = resolveAgentActivityStatus(thread, working, waitingWorkers.length);

  return (
    <AgentRowView
      row={row}
      status={status}
      thread={thread}
      workersNeedingYou={waitingWorkers}
      watchedKey={watchedKey}
      isCurrent={isCurrent}
      showHost={showHost}
      density={density}
      actions={actions}
    />
  );
}

function RemoteAgentRow({
  row,
  isCurrent,
  showHost,
  density,
  actions,
}: {
  readonly row: Extract<LiveAgentRow, { readonly location: "remote" }>;
  readonly isCurrent: boolean;
  readonly showHost: boolean;
  readonly density: RowDensity | undefined;
  readonly actions: AgentRowActions;
}) {
  const { controller } = row;
  const { store } = controller;
  const agent = row.agent;
  const thread = useSyncExternalStore(
    store.subscribe,
    () => threadIndex(store.getState().threads).get(agent.primaryThreadId),
    () => threadIndex(store.getState().threads).get(agent.primaryThreadId),
  );
  const working = useSyncExternalStore(
    store.subscribe,
    () => selectWorkingCount(store.getState(), agent),
    () => selectWorkingCount(store.getState(), agent),
  );
  const waitingKey = useSyncExternalStore(
    store.subscribe,
    () => selectWaitingWorkers(store.getState(), agent),
    () => selectWaitingWorkers(store.getState(), agent),
  );
  const watchedKey = useSyncExternalStore(
    store.subscribe,
    () => selectWatchedKey(store.getState(), agent),
    () => selectWatchedKey(store.getState(), agent),
  );
  const waitingWorkers = waitingList(waitingKey);
  const status = resolveAgentActivityStatus(thread, working, waitingWorkers.length);

  return (
    <AgentRowView
      row={row}
      status={status}
      thread={thread}
      workersNeedingYou={waitingWorkers}
      watchedKey={watchedKey}
      isCurrent={isCurrent}
      showHost={showHost}
      density={density}
      actions={actions}
    />
  );
}
