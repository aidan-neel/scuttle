import type { ScuttleApiClient } from "@scuttle/client-runtime";
import type {
  EnvironmentId,
  AgentDelegation,
  AgentDetail,
  DelegationLink,
  GitBranchInfo,
  GlobalAgentContext,
  ModelSelection,
  OrganizeThreadInput,
  Project,
  Thread,
  ThreadDetail,
  UpdateGlobalAgentContextInput,
} from "@scuttle/contracts";
import type { AgentId, ProjectId } from "@scuttle/shared/ids";
import type { AgentActions } from "./agentActions.ts";
import type { WorkspaceState } from "./workspaceReducer.ts";

export interface LoadOptions {
  readonly force?: boolean;
}

type ApiPassthroughKeys =
  | "listDirectory"
  | "createThread"
  | "sendTurn"
  | "rewindThread"
  | "getRewindPreflight"
  | "editQueuedTurn"
  | "cancelQueuedTurn"
  | "promoteQueuedTurn"
  | "getPerformanceSummary"
  | "updatePerformanceSettings"
  | "rateModelRun"
  | "deletePerformanceRun"
  | "interruptTurn"
  | "stopWorkers"
  | "compactThread"
  | "clearThread"
  | "updateThread"
  | "deleteThread"
  | "respondApproval"
  | "refreshProviders"
  | "updateProvider"
  | "getSkillDetail"
  | "updateSkillSettings"
  | "updateModelTiers"
  | "setModelStackEnabled";

export interface WorkspaceActions extends AgentActions, Pick<ScuttleApiClient, ApiPassthroughKeys> {
  readonly selectProject: (projectId: ProjectId | null) => void;
  readonly setActiveThread: (threadId: string | null) => void;
  readonly setDefaultModelSelection: (selection: ModelSelection) => void;
  readonly reconcileDefaultModelSelection: () => void;
  readonly refreshWorkspace: () => Promise<void>;
  readonly loadBranches: (
    projectId: ProjectId,
    options?: LoadOptions,
  ) => Promise<ReadonlyArray<GitBranchInfo>>;
  readonly loadDelegationLinks: (options?: LoadOptions) => Promise<ReadonlyArray<DelegationLink>>;
  readonly loadThreadDelegations: (
    threadId: string,
    options?: LoadOptions,
  ) => Promise<ReadonlyArray<AgentDelegation>>;
  readonly cancelThreadDelegation: (delegationId: string) => Promise<AgentDelegation | null>;
  readonly addProject: (path: string, environmentId?: EnvironmentId | null) => Promise<Project>;
  readonly ensureScratchProject: (environmentId: EnvironmentId | null) => Promise<Project>;
  readonly deleteProject: (projectId: ProjectId) => Promise<void>;
  readonly loadThreadDetail: (threadId: string, options?: LoadOptions) => Promise<ThreadDetail>;
  readonly loadAgentDetail: (agentId: AgentId, options?: LoadOptions) => Promise<AgentDetail>;
  readonly settleThread: (threadId: string, settled: boolean) => Promise<Thread>;
  readonly organizeThread: (threadId: string, input: OrganizeThreadInput) => Promise<Thread>;
  readonly renameThread: (threadId: string, title: string) => Promise<Thread>;
  readonly updateGlobalAgentContext: (
    input: UpdateGlobalAgentContextInput,
  ) => Promise<GlobalAgentContext>;
}

export interface Workspace extends WorkspaceState, WorkspaceActions {}
