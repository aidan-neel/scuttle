import {
  AcpRegistryAgentSummary,
  Agent,
  AgentCheckIn,
  AgentDelegation,
  AgentDelegationQuestion,
  AgentDetail,
  AgentIssue,
  AgentIssueActivity,
  AgentMemory,
  AssignAgentIssueResult,
  CompactThreadResult,
  DirectoryListing,
  GitBranchInfo,
  LocalImageStatus,
  ModelPerfRun,
  ModelPerformanceSummary,
  PerformanceSettings,
  Project,
  ProjectGithubSync,
  PromoteThreadToAgentResult,
  ProviderSnapshot,
  QueuedTurn,
  RewindPreflight,
  RewindThreadResult,
  ScopedModelTierConfigs,
  ScuttleSkill,
  ScuttleSkillDetail,
  SendTurnResult,
  SkillSettings,
  Thread,
  ThreadDetail,
  ThreadTurn,
  ThreadVisualization,
  UploadedAttachment,
  UsageReport,
  WorkspaceSnapshot,
  ClearThreadResult,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

import { lazyDecode } from "./httpHelpers.ts";

export const decodeWorkspace = lazyDecode(WorkspaceSnapshot);
export const decodeAgents = lazyDecode(Schema.Array(Agent));
export const decodeAgent = lazyDecode(Agent);
export const decodeAgentDetail = lazyDecode(AgentDetail);
export const decodeAgentMemories = lazyDecode(Schema.Array(AgentMemory));
export const decodeAgentMemory = lazyDecode(AgentMemory);
export const decodeAgentIssues = lazyDecode(Schema.Array(AgentIssue));
export const decodeAgentIssue = lazyDecode(AgentIssue);
export const decodeGithubSync = lazyDecode(ProjectGithubSync);
export const decodeGithubSyncs = lazyDecode(Schema.Array(ProjectGithubSync));
export const decodeAgentIssueActivities = lazyDecode(Schema.Array(AgentIssueActivity));
export const decodeAgentIssueActivity = lazyDecode(AgentIssueActivity);
export const decodeAgentDelegation = lazyDecode(AgentDelegation);
export const decodeAgentDelegationQuestion = lazyDecode(AgentDelegationQuestion);
export const decodeAgentDelegationQuestions = lazyDecode(Schema.Array(AgentDelegationQuestion));
export const decodeAssignIssueResult = lazyDecode(AssignAgentIssueResult);
export const decodeAgentCheckIn = lazyDecode(AgentCheckIn);
export const decodePromoteResult = lazyDecode(PromoteThreadToAgentResult);
export const decodeProject = lazyDecode(Project);
export const decodeBranches = lazyDecode(Schema.Array(GitBranchInfo));
export const decodeDirectory = lazyDecode(DirectoryListing);
export const decodeProviders = lazyDecode(Schema.Array(ProviderSnapshot));
export const decodeProvider = lazyDecode(ProviderSnapshot);
export const decodeAcpRegistryAgents = lazyDecode(Schema.Array(AcpRegistryAgentSummary));
export const decodeThread = lazyDecode(Thread);
export const decodeThreadDetail = lazyDecode(ThreadDetail);
export const decodeCompactThreadResult = lazyDecode(CompactThreadResult);
export const decodeTurn = lazyDecode(ThreadTurn);
export const decodeUploadedAttachment = lazyDecode(UploadedAttachment);
export const decodeLocalImageStatus = lazyDecode(LocalImageStatus);
export const decodeSkills = lazyDecode(Schema.Array(ScuttleSkill));
export const decodeSkillDetail = lazyDecode(ScuttleSkillDetail);
export const decodeSkillSettings = lazyDecode(SkillSettings);
export const decodeModelTiers = lazyDecode(ScopedModelTierConfigs);
export const decodeUsageReport = lazyDecode(UsageReport);
export const decodeSendTurnResponse = lazyDecode(Schema.Union([SendTurnResult, ThreadTurn]));
export const decodeRewindResult = lazyDecode(RewindThreadResult);
export const decodeRewindPreflight = lazyDecode(RewindPreflight);
export const decodeQueuedTurn = lazyDecode(QueuedTurn);
export const decodeQueuedTurns = lazyDecode(Schema.Array(QueuedTurn));
export const decodeSendTurnResult = lazyDecode(SendTurnResult);
export const decodeVisualizations = lazyDecode(Schema.Array(ThreadVisualization));
export const decodePerformanceSummary = lazyDecode(ModelPerformanceSummary);
export const decodePerformanceSettings = lazyDecode(PerformanceSettings);
export const decodePerfRun = lazyDecode(ModelPerfRun);
export const decodeClearThreadResult = lazyDecode(ClearThreadResult);

export const toSendTurnResult = (response: SendTurnResult | ThreadTurn): SendTurnResult =>
  "kind" in response ? response : { kind: "started", turn: response };
