import {
  EMPTY_SCOPED_MODEL_TIERS,
  type Agent,
  type AgentDelegation,
  type AgentDetail,
  type AgentIssue,
  type AgentIssueActivity,
  type DelegationLink,
  type GitBranchInfo,
  type ModelSelection,
  type Project,
  type ProviderSnapshot,
  type ScopedModelTierConfigs,
  type ScuttleSkill,
  type ServerPushEvent,
  type Thread,
  type ThreadDetail,
  type ThreadTurn,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import {
  type AgentSlice,
  agentDetailLoaded,
  applyAgentEvent,
  countNeedsYou,
  mergeDelegationLinks,
  mergeThreadDelegations,
  removeKey,
} from "./agentState.ts";
import { upsertById, upsertByUpdatedAtDesc } from "./collections.ts";
import {
  FALLBACK_SELECTION,
  pickBestSelection,
  readStoredSelection,
  writeStoredSelection,
} from "./modelSelection.ts";
import {
  applyChannelDelta,
  applyPendingTurnDeltas,
  applyThreadExtrasEvent,
  mergeThreadDetailSnapshot,
  type PendingTurnDelta,
  queuePendingDelta,
  threadIdOfExtrasEvent,
  touchThreadDetail,
} from "./threadDetailReducer.ts";

export interface WorkspaceState extends AgentSlice {
  readonly loading: boolean;
  readonly syncEpoch: number;
  readonly projects: ReadonlyArray<Project>;
  readonly threads: ReadonlyArray<Thread>;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly skills: ReadonlyArray<ScuttleSkill>;
  readonly modelTiers: ScopedModelTierConfigs;
  readonly threadDetails: Readonly<Record<string, ThreadDetail>>;
  readonly threadDetailEpochs: Readonly<Record<string, number>>;
  readonly branchesByProject: Readonly<Record<string, ReadonlyArray<GitBranchInfo>>>;
  readonly selectedProjectId: ProjectId | null;
  readonly activeThreadId: string | null;
  readonly defaultModelSelection: ModelSelection;
  readonly error: string | null;
  readonly agentThreadIds: ReadonlySet<string>;
  readonly perfRevision: number;
}

export type Action =
  | {
      readonly kind: "loaded";
      readonly projects: ReadonlyArray<Project>;
      readonly threads: ReadonlyArray<Thread>;
      readonly providers: ReadonlyArray<ProviderSnapshot>;
      readonly agents: ReadonlyArray<Agent>;
      readonly issues?: ReadonlyArray<AgentIssue> | undefined;
      readonly skills?: ReadonlyArray<ScuttleSkill> | undefined;
      readonly modelTiers?: ScopedModelTierConfigs | undefined;
    }
  | { readonly kind: "error"; readonly message: string | null }
  | { readonly kind: "wsReconnected" }
  | { readonly kind: "selectProject"; readonly projectId: ProjectId | null }
  | { readonly kind: "setActiveThread"; readonly threadId: string | null }
  | { readonly kind: "setModelSelection"; readonly selection: ModelSelection }
  | { readonly kind: "reconcileModelSelection" }
  | {
      readonly kind: "branchesLoaded";
      readonly projectId: string;
      readonly branches: ReadonlyArray<GitBranchInfo>;
    }
  | {
      readonly kind: "delegationLinksLoaded";
      readonly links: ReadonlyArray<DelegationLink>;
      readonly syncEpoch?: number;
    }
  | {
      readonly kind: "threadDelegationsLoaded";
      readonly threadId: string;
      readonly delegations: ReadonlyArray<AgentDelegation>;
      readonly syncEpoch?: number;
    }
  | {
      readonly kind: "threadDetailLoaded";
      readonly detail: ThreadDetail;
      readonly syncEpoch?: number;
    }
  | {
      readonly kind: "agentDetailLoaded";
      readonly detail: AgentDetail;
      readonly syncEpoch?: number;
    }
  | {
      readonly kind: "issueActivitiesLoaded";
      readonly issueId: string;
      readonly activities: ReadonlyArray<AgentIssueActivity>;
    }
  | { readonly kind: "push"; readonly event: ServerPushEvent }
  | { readonly kind: "pushBatch"; readonly events: ReadonlyArray<ServerPushEvent> };

export const createInitialWorkspaceState = (): WorkspaceState => ({
  loading: true,
  syncEpoch: 0,
  projects: [],
  threads: [],
  providers: [],
  skills: [],
  modelTiers: EMPTY_SCOPED_MODEL_TIERS,
  threadDetails: {},
  threadDetailEpochs: {},
  agents: [],
  agentWork: {},
  agentWorkEpochs: {},
  issues: [],
  needsYouIssueCount: 0,
  issueActivities: {},
  delegationLinks: [],
  delegationLinksEpoch: null,
  threadDelegations: {},
  threadDelegationEpochs: {},
  pushedDelegationIds: new Set<string>(),
  branchesByProject: {},
  selectedProjectId: null,
  activeThreadId: null,
  defaultModelSelection: readStoredSelection() ?? FALLBACK_SELECTION,
  error: null,
  agentThreadIds: new Set<string>(),
  perfRevision: 0,
});

const computeAgentThreadIds = (agents: ReadonlyArray<Agent>): ReadonlySet<string> =>
  new Set(agents.map((agent) => agent.primaryThreadId));

const flushPendingDeltas = (
  state: WorkspaceState,
  pendingByThread: Map<string, Map<string, PendingTurnDelta>>,
): WorkspaceState => {
  const nextThreadDetails = applyPendingTurnDeltas(
    state.threadDetails,
    state.activeThreadId,
    pendingByThread,
  );
  return nextThreadDetails === state.threadDetails
    ? state
    : { ...state, threadDetails: nextThreadDetails };
};

const mapDetailTurns = (
  state: WorkspaceState,
  threadId: string,
  mapTurn: (turn: ThreadTurn) => ThreadTurn,
): WorkspaceState => {
  const detail = state.threadDetails[threadId];
  if (!detail) return state;
  let changed = false;
  const turns = detail.turns.map((turn) => {
    const next = mapTurn(turn);
    if (next !== turn) changed = true;
    return next;
  });
  if (!changed) return state;
  return {
    ...state,
    threadDetails: touchThreadDetail(
      state.threadDetails,
      threadId,
      { ...detail, turns },
      state.activeThreadId,
    ),
  };
};

const applyCoreEvent = (state: WorkspaceState, event: ServerPushEvent): WorkspaceState => {
  switch (event.kind) {
    case "project.upserted": {
      const projects = upsertById(state.projects, event.project, true);
      const selectedProjectId = state.selectedProjectId ?? event.project.id;
      return { ...state, projects, selectedProjectId };
    }
    case "project.deleted": {
      const projects = state.projects.filter((p) => p.id !== event.projectId);
      const threads = state.threads.filter((t) => t.projectId !== event.projectId);
      const branchesByProject = removeKey(state.branchesByProject, event.projectId);
      const selectedProjectId =
        state.selectedProjectId === event.projectId
          ? (projects[0]?.id ?? null)
          : state.selectedProjectId;
      return { ...state, projects, threads, branchesByProject, selectedProjectId };
    }
    case "thread.upserted": {
      const threads = upsertByUpdatedAtDesc(state.threads, event.thread);
      const existingDetail = state.threadDetails[event.thread.id];
      const threadDetails = existingDetail
        ? touchThreadDetail(
            state.threadDetails,
            event.thread.id,
            { ...existingDetail, thread: event.thread },
            state.activeThreadId,
          )
        : state.threadDetails;
      return { ...state, threads, threadDetails };
    }
    case "thread.deleted": {
      const threads = state.threads.filter((t) => t.id !== event.threadId);
      const threadDetails = removeKey(state.threadDetails, event.threadId);
      const threadDetailEpochs = removeKey(state.threadDetailEpochs, event.threadId);
      return { ...state, threads, threadDetails, threadDetailEpochs };
    }
    case "turn.upserted": {
      const detail = state.threadDetails[event.turn.threadId];
      if (!detail) return state;
      const turns = upsertById(detail.turns, event.turn, false);
      return {
        ...state,
        threadDetails: touchThreadDetail(
          state.threadDetails,
          event.turn.threadId,
          { ...detail, turns },
          state.activeThreadId,
        ),
      };
    }
    case "turn.delta":
      return mapDetailTurns(state, event.threadId, (turn) => {
        if (turn.id !== event.turnId) return turn;
        if (event.channel === "assistant") {
          const next = applyChannelDelta(turn.assistantMessage, event.delta, event.offset);
          return next === turn.assistantMessage ? turn : { ...turn, assistantMessage: next };
        }
        const next = applyChannelDelta(turn.thinkingText, event.delta, event.offset);
        return next === turn.thinkingText ? turn : { ...turn, thinkingText: next };
      });
    case "turn.activity":
      return mapDetailTurns(state, event.activity.threadId, (turn) =>
        turn.id === event.activity.turnId
          ? { ...turn, activities: [...upsertById(turn.activities, event.activity, false)] }
          : turn,
      );
    case "approval.updated":
      return mapDetailTurns(state, event.approval.threadId, (turn) =>
        turn.id === event.approval.turnId
          ? { ...turn, approvals: [...upsertById(turn.approvals, event.approval, false)] }
          : turn,
      );
    case "provider.updated": {
      const providers = upsertById(state.providers, event.provider, false);
      const defaultModelSelection = pickBestSelection(
        providers,
        readStoredSelection() ?? state.defaultModelSelection,
      );
      return { ...state, providers, defaultModelSelection };
    }
    case "modelTiers.updated":
      return { ...state, modelTiers: event.modelTiers };
    case "perf.recorded":
      return { ...state, perfRevision: state.perfRevision + 1 };
    default: {
      const threadId = threadIdOfExtrasEvent(event);
      const threadDetailEpochs =
        event.kind === "thread.rewound"
          ? removeKey(state.threadDetailEpochs, event.threadId)
          : state.threadDetailEpochs;
      const detail = threadId === null ? undefined : state.threadDetails[threadId];
      if (threadId === null || detail === undefined) {
        return threadDetailEpochs === state.threadDetailEpochs
          ? state
          : { ...state, threadDetailEpochs };
      }
      const next = applyThreadExtrasEvent(detail, event);
      if (next === detail) {
        return threadDetailEpochs === state.threadDetailEpochs
          ? state
          : { ...state, threadDetailEpochs };
      }
      return {
        ...state,
        threadDetailEpochs,
        threadDetails: touchThreadDetail(state.threadDetails, threadId, next, state.activeThreadId),
      };
    }
  }
};

const applyPushEvent = (state: WorkspaceState, event: ServerPushEvent): WorkspaceState => {
  const agentSlice = applyAgentEvent(state, event);
  if (agentSlice === state) {
    return applyCoreEvent(state, event);
  }
  const withAgentSlice: WorkspaceState = {
    ...state,
    ...agentSlice,
    agentThreadIds:
      agentSlice.agents === state.agents
        ? state.agentThreadIds
        : computeAgentThreadIds(agentSlice.agents),
  };
  return applyCoreEvent(withAgentSlice, event);
};

const applyPushBatch = (
  state: WorkspaceState,
  events: ReadonlyArray<ServerPushEvent>,
): WorkspaceState => {
  if (events.length === 0) return state;
  let nextState = state;
  const pendingByThread = new Map<string, Map<string, PendingTurnDelta>>();

  for (const event of events) {
    if (event.kind === "turn.delta") {
      if (
        !queuePendingDelta(
          pendingByThread,
          event.threadId,
          event.turnId,
          event.channel,
          event.delta,
          event.offset,
        )
      ) {
        nextState = flushPendingDeltas(nextState, pendingByThread);
        queuePendingDelta(
          pendingByThread,
          event.threadId,
          event.turnId,
          event.channel,
          event.delta,
          event.offset,
        );
      }
      continue;
    }

    nextState = flushPendingDeltas(nextState, pendingByThread);
    nextState = applyPushEvent(nextState, event);
  }

  return flushPendingDeltas(nextState, pendingByThread);
};

const withLoadedThreadDetail = (
  state: WorkspaceState,
  incoming: ThreadDetail,
  extra?: Partial<WorkspaceState>,
): WorkspaceState => {
  const merged = mergeThreadDetailSnapshot(state.threadDetails[incoming.thread.id], incoming);
  return {
    ...state,
    ...extra,
    threads: upsertById(state.threads, merged.thread, true),
    threadDetails: touchThreadDetail(
      state.threadDetails,
      merged.thread.id,
      merged,
      state.activeThreadId,
    ),
    threadDetailEpochs: { ...state.threadDetailEpochs, [merged.thread.id]: state.syncEpoch },
  };
};

export const reduceWorkspaceState = (state: WorkspaceState, action: Action): WorkspaceState => {
  switch (action.kind) {
    case "loaded": {
      const selectedProjectId =
        state.selectedProjectId && action.projects.some((p) => p.id === state.selectedProjectId)
          ? state.selectedProjectId
          : (action.projects[0]?.id ?? null);
      const defaultModelSelection = pickBestSelection(
        action.providers,
        readStoredSelection() ?? state.defaultModelSelection,
      );
      const issues = action.issues ?? state.issues;
      return {
        ...state,
        loading: false,
        projects: action.projects,
        threads: action.threads,
        providers: action.providers,
        agents: action.agents,
        issues,
        needsYouIssueCount:
          action.issues !== undefined ? countNeedsYou(issues) : state.needsYouIssueCount,
        skills: action.skills ?? state.skills,
        modelTiers: action.modelTiers ?? state.modelTiers,
        agentThreadIds: computeAgentThreadIds(action.agents),
        selectedProjectId,
        defaultModelSelection,
        error: null,
      };
    }
    case "error":
      return { ...state, loading: false, error: action.message };
    case "wsReconnected":
      return {
        ...state,
        syncEpoch: state.syncEpoch + 1,
        pushedDelegationIds:
          state.pushedDelegationIds.size === 0 ? state.pushedDelegationIds : new Set<string>(),
      };
    case "selectProject":
      return { ...state, selectedProjectId: action.projectId };
    case "setActiveThread":
      return state.activeThreadId === action.threadId
        ? state
        : { ...state, activeThreadId: action.threadId };
    case "setModelSelection":
      writeStoredSelection(action.selection);
      return { ...state, defaultModelSelection: action.selection };
    case "reconcileModelSelection": {
      const next = pickBestSelection(
        state.providers,
        readStoredSelection() ?? state.defaultModelSelection,
      );
      if (
        next.providerId === state.defaultModelSelection.providerId &&
        next.model === state.defaultModelSelection.model &&
        next.effort === state.defaultModelSelection.effort
      ) {
        return state;
      }
      writeStoredSelection(next);
      return { ...state, defaultModelSelection: next };
    }
    case "branchesLoaded":
      if (!state.projects.some((project) => project.id === action.projectId)) return state;
      return {
        ...state,
        branchesByProject: { ...state.branchesByProject, [action.projectId]: action.branches },
      };
    case "delegationLinksLoaded":
      if (action.syncEpoch !== undefined && action.syncEpoch !== state.syncEpoch) return state;
      return {
        ...state,
        delegationLinks: mergeDelegationLinks(
          state.delegationLinks,
          action.links,
          state.pushedDelegationIds,
        ),
        delegationLinksEpoch: state.syncEpoch,
      };
    case "threadDelegationsLoaded":
      if (action.syncEpoch !== undefined && action.syncEpoch !== state.syncEpoch) return state;
      return {
        ...state,
        threadDelegations: {
          ...state.threadDelegations,
          [action.threadId]: mergeThreadDelegations(
            state.threadDelegations[action.threadId],
            action.delegations,
            state.pushedDelegationIds,
          ),
        },
        threadDelegationEpochs: {
          ...state.threadDelegationEpochs,
          [action.threadId]: state.syncEpoch,
        },
      };
    case "threadDetailLoaded":
      if (action.syncEpoch !== undefined && action.syncEpoch !== state.syncEpoch) return state;
      return withLoadedThreadDetail(state, action.detail);
    case "agentDetailLoaded": {
      if (action.syncEpoch !== undefined && action.syncEpoch !== state.syncEpoch) return state;
      const agentSlice = agentDetailLoaded(state, action.detail, state.syncEpoch);
      return withLoadedThreadDetail(state, action.detail.primaryThread, {
        ...agentSlice,
        agentThreadIds: computeAgentThreadIds(agentSlice.agents),
      });
    }
    case "issueActivitiesLoaded":
      return {
        ...state,
        issueActivities: {
          ...state.issueActivities,
          [action.issueId]: action.activities,
        },
      };
    case "push":
      return applyPushEvent(state, action.event);
    case "pushBatch":
      return applyPushBatch(state, action.events);
  }
};
