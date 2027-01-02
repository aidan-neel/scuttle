import { MessageSender } from "./agentMessage.ts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  AgentDelegation,
  AgentDelegationKind,
  AgentDelegationQuestion,
  AgentModelRole,
  AgentModelStack,
  BotAvatar,
} from "./agent.ts";
import { EnvironmentBinding } from "./environment.ts";
import {
  EffortLevel,
  ModelSelection,
  ProviderKind,
  RuntimeMode,
  WorkerRuntimeMode,
} from "./provider.ts";
import { ProjectCandidate, ProjectMatchSource, ProjectTarget } from "./projectResolve.ts";
import { PendingApproval, Thread, ThreadRuntime } from "./thread.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

export const REMOTE_AGENT_CREATE_FEATURE = "agent-create";

export const RemoteToolName = Schema.Literals([
  "scuttle_thread_launch",
  "scuttle_thread_send",
  "scuttle_thread_wait",
  "scuttle_thread_interrupt",
  "scuttle_thread_read",
  "scuttle_thread_list",
  "scuttle_thread_search",
  "scuttle_worktree_list",
  "scuttle_worktree_status",
  "scuttle_worktree_handoff",
  "scuttle_project_create",
  "scuttle_project_list",
  "scuttle_agent_create",
  "scuttle_agent_list",
  "scuttle_agent_read",
  "scuttle_agent_message",
  "scuttle_task_status",
  "scuttle_task_cancel",
  "scuttle_task_message",
  "scuttle_task_steer",
  "scuttle_task_answer",
  "scuttle_task_approve",
]);
export type RemoteToolName = typeof RemoteToolName.Type;

export const RemoteCaller = Schema.Struct({
  sender: Schema.optionalKey(MessageSender),
  environment: Schema.NullOr(EnvironmentBinding),
  threadId: ThreadId,
  title: Schema.String,
  providerKind: ProviderKind,
  runtimeMode: RuntimeMode,
  depth: Schema.Number,
});
export type RemoteCaller = typeof RemoteCaller.Type;

export const RemoteAgentCreateOrigin = Schema.Literals(["agent", "user"]);
export type RemoteAgentCreateOrigin = typeof RemoteAgentCreateOrigin.Type;

export const RemoteAgentCreateArgs = Schema.Struct({
  requestId: Schema.String.check(Schema.isBetweenLength(1, 200)),
  origin: RemoteAgentCreateOrigin,
  name: NonEmpty,
  purpose: Schema.optionalKey(Schema.String),
  instructionsMd: Schema.optionalKey(Schema.String),
  useGlobalContext: Schema.optionalKey(Schema.Boolean),
  runtime: Schema.optionalKey(ThreadRuntime),
  modelSelection: Schema.optionalKey(ModelSelection),
  project: ProjectTarget,
  avatar: Schema.optionalKey(BotAvatar),
  modelStack: Schema.optionalKey(AgentModelStack),
  checkInIntervalMinutes: Schema.optionalKey(Schema.Number),
  startOnboarding: Schema.optionalKey(Schema.Boolean),
});
export type RemoteAgentCreateArgs = typeof RemoteAgentCreateArgs.Type;

export const InboundDelegationTask = Schema.Struct({
  title: NonEmpty,
  brief: NonEmpty,
  role: Schema.optionalKey(AgentModelRole),
  kind: Schema.optionalKey(AgentDelegationKind),
  runtime: Schema.optionalKey(ThreadRuntime),
  runtimeMode: Schema.optionalKey(WorkerRuntimeMode),
  providerId: Schema.optionalKey(NonEmpty),
  model: Schema.optionalKey(NonEmpty),
  effort: Schema.optionalKey(EffortLevel),
  helperModels: ModelSelection.fields.helperModels,
  branch: Schema.optionalKey(NonEmpty),
  headBranch: Schema.optionalKey(NonEmpty),
  shareWorktreeWith: Schema.optionalKey(NonEmpty),
});
export type InboundDelegationTask = typeof InboundDelegationTask.Type;

export const InboundDelegationInput = Schema.Struct({
  requestId: Schema.String.check(Schema.isBetweenLength(1, 200)),
  caller: RemoteCaller,
  project: ProjectTarget,
  task: InboundDelegationTask,
});
export type InboundDelegationInput = typeof InboundDelegationInput.Type;

export const ApprovalRequest = PendingApproval;
export type ApprovalRequest = typeof ApprovalRequest.Type;

export const RemoteWorkerSnapshot = Schema.Struct({
  delegation: AgentDelegation,
  thread: Thread,
  questions: Schema.Array(AgentDelegationQuestion),
  approvals: Schema.Array(ApprovalRequest),
  /** What the worker is doing now, or did last. Older machines leave it out. */
  doing: Schema.optionalKey(Schema.String),
});
export type RemoteWorkerSnapshot = typeof RemoteWorkerSnapshot.Type;

export const InboundDelegationFailure = Schema.Struct({
  seat: Schema.String,
  message: Schema.String,
});
export type InboundDelegationFailure = typeof InboundDelegationFailure.Type;

export const InboundDelegationWarning = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
});
export type InboundDelegationWarning = typeof InboundDelegationWarning.Type;

export const InboundDelegationResult = Schema.Struct({
  project: ProjectCandidate,
  matchedBy: ProjectMatchSource,
  workers: Schema.Array(RemoteWorkerSnapshot),
  failures: Schema.Array(InboundDelegationFailure),
  warnings: Schema.Array(InboundDelegationWarning),
});
export type InboundDelegationResult = typeof InboundDelegationResult.Type;

export const OrchestrateInput = Schema.Struct({
  caller: RemoteCaller,
  project: Schema.optionalKey(ProjectTarget),
  tool: RemoteToolName,
  args: Schema.Record(Schema.String, Schema.Unknown),
});
export type OrchestrateInput = typeof OrchestrateInput.Type;

export const OrchestrateResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("ok"), result: Schema.Unknown }),
  Schema.Struct({ kind: Schema.Literal("error"), message: Schema.String }),
]);
export type OrchestrateResult = typeof OrchestrateResult.Type;
