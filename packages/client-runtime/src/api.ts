import {
  type AcceptGithubVersionInput,
  AcpRegistryAgentSummary,
  Agent,
  AgentCheckIn,
  AgentDelegation,
  AgentDelegationQuestion,
  AgentDetail,
  AgentIssue,
  AgentIssueActivity,
  AgentMemory,
  type AskDelegationParentInput,
  type AssignAgentIssueInput,
  AssignAgentIssueResult,
  type CompactThreadInput,
  CompactThreadResult,
  type CreateAgentInput,
  type CreateIssueCommentInput,
  type CreateIssueInput,
  type CreateMemoryInput,
  type CreateProjectInput,
  type CreateProviderInstanceInput,
  type CreateThreadInput,
  type DelegateAgentTaskInput,
  DirectoryListing,
  type EditQueuedTurnInput,
  type EnsureScratchProjectInput,
  GitBranchInfo,
  ProjectGithubSync,
  type InstallAcpAgentInput,
  LocalImageStatus,
  type ModelPerfQueryInput,
  ModelPerfRun,
  ModelPerformanceSummary,
  type ModelTierConfig,
  type ModelTierScope,
  PerformanceSettings,
  Project,
  type ProviderConfigPatch,
  ProviderSnapshot,
  QueuedTurn,
  type RateModelRunInput,
  type RenameThreadInput,
  type RespondApprovalInput,
  RewindPreflight,
  type RewindThreadInput,
  RewindThreadResult,
  ScopedModelTierConfigs,
  ScuttleSkill,
  ScuttleSkillDetail,
  type SendTurnInput,
  SkillSettings,
  SendTurnResult,
  type OrganizeThreadInput,
  type SettleThreadInput,
  type SetupAgentStartInput,
  Thread,
  ThreadDetail,
  ThreadTurn,
  ThreadVisualization,
  type TriggerCheckInInput,
  type UpdateAgentInput,
  type UpdateIssueInput,
  type UpdateMemoryInput,
  type UpdateSkillSettingsInput,
  type UpdateThreadInput,
  UploadedAttachment,
  type UsageProviderFilter,
  type UsageRange,
  UsageReport,
  WorkspaceSnapshot,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  lazyDecode,
  patchJson,
  postJson,
  putJson,
  requestJsonSync,
  requestVoid,
} from "./httpHelpers.ts";

export { createScuttleGitApi, type GitTargetRef, type ScuttleGitApi } from "./gitApi.ts";
export { describeApiError } from "./httpHelpers.ts";

const decodeWorkspace = lazyDecode(WorkspaceSnapshot);
const decodeAgents = lazyDecode(Schema.Array(Agent));
const decodeAgent = lazyDecode(Agent);
const decodeAgentDetail = lazyDecode(AgentDetail);
const decodeAgentMemories = lazyDecode(Schema.Array(AgentMemory));
const decodeAgentMemory = lazyDecode(AgentMemory);
const decodeAgentIssues = lazyDecode(Schema.Array(AgentIssue));
const decodeAgentIssue = lazyDecode(AgentIssue);
const decodeGithubSync = lazyDecode(ProjectGithubSync);
const decodeGithubSyncs = lazyDecode(Schema.Array(ProjectGithubSync));
const decodeAgentIssueActivities = lazyDecode(Schema.Array(AgentIssueActivity));
const decodeAgentIssueActivity = lazyDecode(AgentIssueActivity);
const decodeAgentDelegation = lazyDecode(AgentDelegation);
const decodeAgentDelegationQuestion = lazyDecode(AgentDelegationQuestion);
const decodeAgentDelegationQuestions = lazyDecode(Schema.Array(AgentDelegationQuestion));
const decodeAssignIssueResult = lazyDecode(AssignAgentIssueResult);
const decodeAgentCheckIn = lazyDecode(AgentCheckIn);
const decodeProject = lazyDecode(Project);
const decodeBranches = lazyDecode(Schema.Array(GitBranchInfo));
const decodeDirectory = lazyDecode(DirectoryListing);
const decodeProviders = lazyDecode(Schema.Array(ProviderSnapshot));
const decodeProvider = lazyDecode(ProviderSnapshot);
const decodeAcpRegistryAgents = lazyDecode(Schema.Array(AcpRegistryAgentSummary));
const decodeThread = lazyDecode(Thread);
const decodeThreadDetail = lazyDecode(ThreadDetail);
const decodeCompactThreadResult = lazyDecode(CompactThreadResult);
const decodeTurn = lazyDecode(ThreadTurn);
const decodeUploadedAttachment = lazyDecode(UploadedAttachment);
const decodeLocalImageStatus = lazyDecode(LocalImageStatus);
const decodeSkills = lazyDecode(Schema.Array(ScuttleSkill));
const decodeSkillDetail = lazyDecode(ScuttleSkillDetail);
const decodeSkillSettings = lazyDecode(SkillSettings);
const decodeModelTiers = lazyDecode(ScopedModelTierConfigs);
const decodeUsageReport = lazyDecode(UsageReport);
const decodeSendTurnResponse = lazyDecode(Schema.Union([SendTurnResult, ThreadTurn]));
const decodeRewindResult = lazyDecode(RewindThreadResult);
const decodeRewindPreflight = lazyDecode(RewindPreflight);
const decodeQueuedTurn = lazyDecode(QueuedTurn);
const decodeQueuedTurns = lazyDecode(Schema.Array(QueuedTurn));
const decodeSendTurnResult = lazyDecode(SendTurnResult);
const decodeVisualizations = lazyDecode(Schema.Array(ThreadVisualization));
const decodePerformanceSummary = lazyDecode(ModelPerformanceSummary);
const decodePerformanceSettings = lazyDecode(PerformanceSettings);
const decodePerfRun = lazyDecode(ModelPerfRun);

const toSendTurnResult = (response: SendTurnResult | ThreadTurn): SendTurnResult =>
  "kind" in response ? response : { kind: "started", turn: response };

const performanceQueryString = (query: ModelPerfQueryInput | undefined): string => {
  const qs = new URLSearchParams();
  if (query?.model) qs.set("model", query.model);
  if (query?.providerId) qs.set("providerId", query.providerId);
  if (query?.category) qs.set("category", query.category);
  if (query?.days !== undefined) qs.set("days", String(query.days));
  if (query?.limit !== undefined) qs.set("limit", String(query.limit));
  return qs.size > 0 ? `?${qs.toString()}` : "";
};

export interface ScuttleApiClient {
  readonly getWorkspace: () => Promise<WorkspaceSnapshot>;
  readonly getUsage: (params?: {
    readonly range?: UsageRange;
    readonly provider?: UsageProviderFilter;
    readonly refresh?: boolean;
  }) => Promise<UsageReport>;
  readonly listSkills: () => Promise<ReadonlyArray<ScuttleSkill>>;
  readonly getSkillDetail: (id: string, file?: string) => Promise<ScuttleSkillDetail>;
  readonly updateSkillSettings: (input: UpdateSkillSettingsInput) => Promise<SkillSettings>;
  readonly getModelTiers: () => Promise<ScopedModelTierConfigs>;
  readonly updateModelTiers: (
    scope: ModelTierScope,
    config: ModelTierConfig,
  ) => Promise<ScopedModelTierConfigs>;
  readonly setModelStackEnabled: (enabled: boolean) => Promise<ScopedModelTierConfigs>;
  readonly createProject: (input: CreateProjectInput) => Promise<Project>;
  readonly ensureScratchProject: (input: EnsureScratchProjectInput) => Promise<Project>;
  readonly deleteProject: (projectId: string) => Promise<void>;
  readonly listBranches: (projectId: string) => Promise<ReadonlyArray<GitBranchInfo>>;
  readonly listDirectory: (
    dirPath?: string,
    options?: { readonly includeFiles?: boolean },
  ) => Promise<DirectoryListing>;
  readonly refreshProviders: () => Promise<ReadonlyArray<ProviderSnapshot>>;
  readonly createProviderInstance: (
    input: CreateProviderInstanceInput,
  ) => Promise<ProviderSnapshot>;
  readonly updateProvider: (
    providerId: string,
    patch: ProviderConfigPatch,
  ) => Promise<ProviderSnapshot>;
  readonly deleteProviderInstance: (providerId: string) => Promise<void>;
  readonly listAcpRegistry: (options?: {
    readonly refresh?: boolean;
  }) => Promise<ReadonlyArray<AcpRegistryAgentSummary>>;
  readonly installAcpAgent: (input: InstallAcpAgentInput) => Promise<ProviderSnapshot>;
  readonly getThreadDetail: (threadId: string) => Promise<ThreadDetail>;
  readonly createThread: (input: CreateThreadInput) => Promise<ThreadDetail>;
  readonly sendTurn: (threadId: string, input: SendTurnInput) => Promise<SendTurnResult>;
  readonly rewindThread: (
    threadId: string,
    input: RewindThreadInput,
  ) => Promise<RewindThreadResult>;
  readonly getRewindPreflight: (
    threadId: string,
    checkpointOrdinal: number,
  ) => Promise<RewindPreflight>;
  readonly listQueuedTurns: (threadId: string) => Promise<ReadonlyArray<QueuedTurn>>;
  readonly editQueuedTurn: (
    threadId: string,
    queuedId: string,
    input: EditQueuedTurnInput,
  ) => Promise<QueuedTurn>;
  readonly cancelQueuedTurn: (threadId: string, queuedId: string) => Promise<void>;
  readonly promoteQueuedTurn: (threadId: string, queuedId: string) => Promise<SendTurnResult>;
  readonly listVisualizations: (threadId: string) => Promise<ReadonlyArray<ThreadVisualization>>;
  readonly getPerformanceSummary: (query?: ModelPerfQueryInput) => Promise<ModelPerformanceSummary>;
  readonly getPerformanceSettings: () => Promise<PerformanceSettings>;
  readonly updatePerformanceSettings: (input: PerformanceSettings) => Promise<PerformanceSettings>;
  readonly rateModelRun: (input: RateModelRunInput) => Promise<ModelPerfRun>;
  readonly deletePerformanceRun: (runId: string) => Promise<void>;
  readonly uploadAttachment: (file: File) => Promise<UploadedAttachment>;
  readonly deleteAttachment: (id: string) => Promise<void>;
  readonly getLocalImageStatus: (threadId: string, path: string) => Promise<LocalImageStatus>;
  readonly interruptTurn: (threadId: string) => Promise<void>;
  readonly stopWorkers: (threadId: string) => Promise<void>;
  readonly settleThread: (threadId: string, input: SettleThreadInput) => Promise<Thread>;
  readonly organizeThread: (threadId: string, input: OrganizeThreadInput) => Promise<Thread>;
  readonly renameThread: (threadId: string, input: RenameThreadInput) => Promise<Thread>;
  readonly compactThread: (
    threadId: string,
    input?: CompactThreadInput,
  ) => Promise<CompactThreadResult>;
  readonly updateThread: (threadId: string, input: UpdateThreadInput) => Promise<Thread>;
  readonly deleteThread: (
    threadId: string,
    options?: { readonly discardWorktreeChanges: boolean },
  ) => Promise<void>;
  readonly respondApproval: (
    threadId: string,
    approvalId: string,
    input: RespondApprovalInput,
  ) => Promise<void>;
  readonly listAgents: () => Promise<ReadonlyArray<Agent>>;
  readonly createAgent: (input: CreateAgentInput) => Promise<Agent>;
  readonly getAgentDetail: (agentId: string) => Promise<AgentDetail>;
  readonly updateAgent: (agentId: string, input: UpdateAgentInput) => Promise<Agent>;
  readonly deleteAgent: (agentId: string) => Promise<void>;
  readonly sendAgentTurn: (agentId: string, input: SendTurnInput) => Promise<ThreadTurn>;
  readonly startAgentSetup: (agentId: string, input?: SetupAgentStartInput) => Promise<ThreadTurn>;
  readonly listAgentMemories: (
    agentId: string,
    query?: string,
  ) => Promise<ReadonlyArray<AgentMemory>>;
  readonly createAgentMemory: (agentId: string, input: CreateMemoryInput) => Promise<AgentMemory>;
  readonly updateAgentMemory: (
    agentId: string,
    memoryId: string,
    input: UpdateMemoryInput,
  ) => Promise<AgentMemory>;
  readonly deleteAgentMemory: (agentId: string, memoryId: string) => Promise<void>;
  readonly listAllIssues: () => Promise<ReadonlyArray<AgentIssue>>;
  readonly listAgentIssues: (agentId: string) => Promise<ReadonlyArray<AgentIssue>>;
  readonly createAgentIssue: (agentId: string, input: CreateIssueInput) => Promise<AgentIssue>;
  readonly updateAgentIssue: (
    agentId: string,
    issueId: string,
    input: UpdateIssueInput,
  ) => Promise<AgentIssue>;
  readonly deleteAgentIssue: (agentId: string, issueId: string) => Promise<void>;
  readonly listIssueActivities: (
    agentId: string,
    issueId: string,
  ) => Promise<ReadonlyArray<AgentIssueActivity>>;
  readonly createIssueComment: (
    agentId: string,
    issueId: string,
    input: CreateIssueCommentInput,
  ) => Promise<AgentIssueActivity>;
  readonly syncAgentIssues: (agentId: string) => Promise<ReadonlyArray<AgentIssue>>;
  readonly listGithubIssueSyncs: () => Promise<ReadonlyArray<ProjectGithubSync>>;
  readonly getGithubIssueSync: (projectId: string) => Promise<ProjectGithubSync>;
  readonly setGithubIssueSync: (projectId: string, enabled: boolean) => Promise<ProjectGithubSync>;
  readonly syncGithubIssuesNow: (projectId: string) => Promise<ProjectGithubSync>;
  readonly acceptGithubIssueVersion: (
    agentId: string,
    issueId: string,
    input?: AcceptGithubVersionInput,
  ) => Promise<AgentIssue>;
  readonly assignAgentIssue: (
    agentId: string,
    issueId: string,
    input?: AssignAgentIssueInput,
  ) => Promise<AssignAgentIssueResult>;
  readonly delegateAgentTask: (
    agentId: string,
    input: DelegateAgentTaskInput,
  ) => Promise<AgentDelegation>;
  readonly cancelAgentDelegation: (
    agentId: string,
    delegationId: string,
  ) => Promise<AgentDelegation>;
  readonly askDelegationParent: (
    agentId: string,
    delegationId: string,
    input: AskDelegationParentInput,
  ) => Promise<AgentDelegationQuestion>;
  readonly listDelegationQuestions: (
    agentId: string,
    delegationId: string,
  ) => Promise<ReadonlyArray<AgentDelegationQuestion>>;
  readonly triggerAgentCheckIn: (
    agentId: string,
    input?: TriggerCheckInInput,
  ) => Promise<AgentCheckIn>;
}

export const createScuttleApiClient = (baseUrl?: string): ScuttleApiClient => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));
  const empty = (path: string, init: RequestInit | undefined) =>
    Effect.runPromise(requestVoid(baseUrl, path, init));
  const githubSyncPath = (projectId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/github-issues/sync`;
  const agentPath = (agentId: string, suffix = "") =>
    `/api/agents/${encodeURIComponent(agentId)}${suffix}`;
  const threadPath = (threadId: string, suffix = "") =>
    `/api/threads/${encodeURIComponent(threadId)}${suffix}`;
  const queuePath = (threadId: string, queuedId: string, suffix = "") =>
    threadPath(threadId, `/queue/${encodeURIComponent(queuedId)}${suffix}`);
  const issuePath = (agentId: string, issueId: string, suffix = "") =>
    agentPath(agentId, `/issues/${encodeURIComponent(issueId)}${suffix}`);
  const delegationPath = (agentId: string, delegationId: string, suffix: string) =>
    agentPath(agentId, `/delegations/${encodeURIComponent(delegationId)}${suffix}`);

  return {
    getWorkspace: () => json("/api/workspace", undefined, decodeWorkspace),
    getUsage: (params) => {
      const qs = new URLSearchParams();
      if (params?.range) qs.set("range", params.range);
      if (params?.provider) qs.set("provider", params.provider);
      if (params?.refresh) qs.set("refresh", "1");
      const query = qs.size > 0 ? `?${qs.toString()}` : "";
      return json(`/api/usage${query}`, undefined, decodeUsageReport);
    },
    listSkills: () => json("/api/skills", undefined, decodeSkills),
    getSkillDetail: (id, file) => {
      const query = file ? `?file=${encodeURIComponent(file)}` : "";
      return json(`/api/skills/${encodeURIComponent(id)}${query}`, undefined, decodeSkillDetail);
    },
    updateSkillSettings: (input) =>
      json("/api/skill-settings", patchJson(input), decodeSkillSettings),
    getModelTiers: () => json("/api/model-tiers", undefined, decodeModelTiers),
    updateModelTiers: (scope, config) =>
      json("/api/model-tiers", putJson({ scope, config }), decodeModelTiers),
    setModelStackEnabled: (enabled) =>
      json("/api/model-tiers/enabled", putJson({ enabled }), decodeModelTiers),
    createProject: (input) => json("/api/projects", postJson(input), decodeProject),
    ensureScratchProject: (input) => json("/api/projects/scratch", postJson(input), decodeProject),
    deleteProject: (projectId) =>
      empty(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" }),
    listBranches: (projectId) =>
      json(`/api/projects/${encodeURIComponent(projectId)}/branches`, undefined, decodeBranches),
    listDirectory: (dirPath, options) => {
      const params = new URLSearchParams();
      if (dirPath) params.set("path", dirPath);
      if (options?.includeFiles) params.set("includeFiles", "1");
      const query = params.size > 0 ? `?${params.toString()}` : "";
      return json(`/api/fs/list${query}`, undefined, decodeDirectory);
    },
    refreshProviders: () => json("/api/providers/refresh", postJson(), decodeProviders),
    createProviderInstance: (input) => json("/api/providers", postJson(input), decodeProvider),
    updateProvider: (providerId, patch) =>
      json(`/api/providers/${encodeURIComponent(providerId)}`, patchJson(patch), decodeProvider),
    deleteProviderInstance: (providerId) =>
      empty(`/api/providers/${encodeURIComponent(providerId)}`, { method: "DELETE" }),
    listAcpRegistry: (options) => {
      const qs = options?.refresh ? "?refresh=1" : "";
      return json(`/api/acp-registry${qs}`, undefined, decodeAcpRegistryAgents);
    },
    installAcpAgent: (input) => json("/api/acp-registry/install", postJson(input), decodeProvider),
    getThreadDetail: (threadId) => json(threadPath(threadId), undefined, decodeThreadDetail),
    createThread: (input) => json("/api/threads", postJson(input), decodeThreadDetail),
    sendTurn: (threadId, input) =>
      json(threadPath(threadId, "/turns"), postJson(input), decodeSendTurnResponse).then(
        toSendTurnResult,
      ),
    rewindThread: (threadId, input) =>
      json(threadPath(threadId, "/rewind"), postJson(input), decodeRewindResult),
    getRewindPreflight: (threadId, checkpointOrdinal) =>
      json(
        threadPath(threadId, `/rewind-preflight?checkpointOrdinal=${checkpointOrdinal}`),
        undefined,
        decodeRewindPreflight,
      ),
    listQueuedTurns: (threadId) =>
      json(threadPath(threadId, "/queue"), undefined, decodeQueuedTurns),
    editQueuedTurn: (threadId, queuedId, input) =>
      json(queuePath(threadId, queuedId), patchJson(input), decodeQueuedTurn),
    cancelQueuedTurn: (threadId, queuedId) =>
      empty(queuePath(threadId, queuedId), { method: "DELETE" }),
    promoteQueuedTurn: (threadId, queuedId) =>
      json(queuePath(threadId, queuedId, "/promote"), postJson(), decodeSendTurnResult),
    listVisualizations: (threadId) =>
      json(threadPath(threadId, "/visualizations"), undefined, decodeVisualizations),
    getPerformanceSummary: (query) =>
      json(`/api/performance${performanceQueryString(query)}`, undefined, decodePerformanceSummary),
    getPerformanceSettings: () =>
      json("/api/performance/settings", undefined, decodePerformanceSettings),
    updatePerformanceSettings: (input) =>
      json("/api/performance/settings", putJson(input), decodePerformanceSettings),
    rateModelRun: (input) => json("/api/performance/rate", postJson(input), decodePerfRun),
    deletePerformanceRun: (runId) =>
      empty(`/api/performance/runs/${encodeURIComponent(runId)}`, { method: "DELETE" }),
    uploadAttachment: (file) => {
      const form = new FormData();
      form.append("file", file, file.name);
      return json("/api/attachments", { method: "POST", body: form }, decodeUploadedAttachment);
    },
    deleteAttachment: (id) =>
      empty(`/api/attachments/${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true }),
    getLocalImageStatus: (threadId, path) =>
      json(
        threadPath(threadId, `/local-image/status?path=${encodeURIComponent(path)}`),
        undefined,
        decodeLocalImageStatus,
      ),
    interruptTurn: (threadId) => empty(threadPath(threadId, "/interrupt"), postJson()),
    stopWorkers: (threadId) => empty(threadPath(threadId, "/workers/stop"), postJson()),
    settleThread: (threadId, input) =>
      json(threadPath(threadId, "/settle"), postJson(input), decodeThread),
    organizeThread: (threadId, input) =>
      json(threadPath(threadId, "/organize"), postJson(input), decodeThread),
    renameThread: (threadId, input) =>
      json(threadPath(threadId, "/rename"), postJson(input), decodeThread),
    compactThread: (threadId, input) =>
      json(threadPath(threadId, "/compact"), postJson(input ?? {}), decodeCompactThreadResult),
    updateThread: (threadId, input) => json(threadPath(threadId), patchJson(input), decodeThread),
    deleteThread: (threadId, options) =>
      empty(
        threadPath(threadId, options?.discardWorktreeChanges ? "?discardWorktreeChanges=1" : ""),
        { method: "DELETE" },
      ),
    respondApproval: (threadId, approvalId, input) =>
      empty(threadPath(threadId, `/approvals/${encodeURIComponent(approvalId)}`), postJson(input)),
    listAgents: () => json("/api/agents", undefined, decodeAgents),
    createAgent: (input) => json("/api/agents", postJson(input), decodeAgent),
    getAgentDetail: (agentId) => json(agentPath(agentId), undefined, decodeAgentDetail),
    updateAgent: (agentId, input) => json(agentPath(agentId), patchJson(input), decodeAgent),
    deleteAgent: (agentId) => empty(agentPath(agentId), { method: "DELETE" }),
    sendAgentTurn: (agentId, input) =>
      json(agentPath(agentId, "/turns"), postJson(input), decodeTurn),
    startAgentSetup: (agentId, input) =>
      json(agentPath(agentId, "/setup/start"), postJson(input ?? {}), decodeTurn),
    listAgentMemories: (agentId, query) => {
      const qs = query && query.trim().length > 0 ? `?q=${encodeURIComponent(query)}` : "";
      return json(agentPath(agentId, `/memories${qs}`), undefined, decodeAgentMemories);
    },
    createAgentMemory: (agentId, input) =>
      json(agentPath(agentId, "/memories"), postJson(input), decodeAgentMemory),
    updateAgentMemory: (agentId, memoryId, input) =>
      json(
        agentPath(agentId, `/memories/${encodeURIComponent(memoryId)}`),
        patchJson(input),
        decodeAgentMemory,
      ),
    deleteAgentMemory: (agentId, memoryId) =>
      empty(agentPath(agentId, `/memories/${encodeURIComponent(memoryId)}`), {
        method: "DELETE",
      }),
    listAllIssues: () => json("/api/issues", undefined, decodeAgentIssues),
    listAgentIssues: (agentId) => json(agentPath(agentId, "/issues"), undefined, decodeAgentIssues),
    createAgentIssue: (agentId, input) =>
      json(agentPath(agentId, "/issues"), postJson(input), decodeAgentIssue),
    updateAgentIssue: (agentId, issueId, input) =>
      json(issuePath(agentId, issueId), patchJson(input), decodeAgentIssue),
    deleteAgentIssue: (agentId, issueId) =>
      empty(issuePath(agentId, issueId), { method: "DELETE" }),
    listIssueActivities: (agentId, issueId) =>
      json(issuePath(agentId, issueId, "/activities"), undefined, decodeAgentIssueActivities),
    createIssueComment: (agentId, issueId, input) =>
      json(issuePath(agentId, issueId, "/comments"), postJson(input), decodeAgentIssueActivity),
    syncAgentIssues: (agentId) =>
      json(agentPath(agentId, "/issues/sync"), postJson(), decodeAgentIssues),
    listGithubIssueSyncs: () => json("/api/github-issues/sync", undefined, decodeGithubSyncs),
    getGithubIssueSync: (projectId) => json(githubSyncPath(projectId), undefined, decodeGithubSync),
    setGithubIssueSync: (projectId, enabled) =>
      json(githubSyncPath(projectId), patchJson({ enabled }), decodeGithubSync),
    syncGithubIssuesNow: (projectId) =>
      json(githubSyncPath(projectId), postJson(), decodeGithubSync),
    acceptGithubIssueVersion: (agentId, issueId, input) =>
      json(issuePath(agentId, issueId, "/github/accept"), postJson(input ?? {}), decodeAgentIssue),
    assignAgentIssue: (agentId, issueId, input) =>
      json(issuePath(agentId, issueId, "/assign"), postJson(input ?? {}), decodeAssignIssueResult),
    delegateAgentTask: (agentId, input) =>
      json(agentPath(agentId, "/delegations"), postJson(input), decodeAgentDelegation),
    cancelAgentDelegation: (agentId, delegationId) =>
      json(delegationPath(agentId, delegationId, "/cancel"), postJson(), decodeAgentDelegation),
    askDelegationParent: (agentId, delegationId, input) =>
      json(
        delegationPath(agentId, delegationId, "/ask"),
        postJson(input),
        decodeAgentDelegationQuestion,
      ),
    listDelegationQuestions: (agentId, delegationId) =>
      json(
        delegationPath(agentId, delegationId, "/questions"),
        undefined,
        decodeAgentDelegationQuestions,
      ),
    triggerAgentCheckIn: (agentId, input) =>
      json(agentPath(agentId, "/checkins"), postJson(input ?? {}), decodeAgentCheckIn),
  };
};
