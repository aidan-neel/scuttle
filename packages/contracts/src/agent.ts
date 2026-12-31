import { BOT_COLORS, BOT_SHAPES } from "@scuttle/shared/botAvatar";
import {
  AgentCheckInId,
  AgentDelegationId,
  AgentDelegationQuestionId,
  AgentId,
  AgentIssueId,
  AgentMemoryId,
  ProjectId,
  ProviderId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { CustomRoleKey, ModelTierSize, TASK_ROLES } from "./astack.ts";
import { AgentIssue } from "./agentIssue.ts";
import { EnvironmentBinding, EnvironmentChoice, EnvironmentHandoff } from "./environment.ts";
import { EffortLevel, ModelSelection, WorkerRuntimeMode } from "./provider.ts";
import { RemoteWorkerRef } from "./remoteWorker.ts";
import { PendingApproval, Thread, ThreadDetail, ThreadRuntime, ThreadTurn } from "./thread.ts";

export const BotAvatar = Schema.Struct({
  shape: Schema.Literals(BOT_SHAPES),
  color: Schema.Literals(BOT_COLORS),
});
export type BotAvatar = typeof BotAvatar.Type;

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const BoundedQuestion = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(4_000),
  Schema.isPattern(/\S/),
);

export const MultiSeatRole = Schema.Literals(["panel", "council"]);
export type MultiSeatRole = typeof MultiSeatRole.Type;
export const isMultiSeatRole = Schema.is(MultiSeatRole);

export const BuiltInAgentModelRole = Schema.Literals([
  ...TASK_ROLES,
  "agent",
  "review",
  ...MultiSeatRole.literals,
]);
export const AgentModelRole = Schema.Union([BuiltInAgentModelRole, CustomRoleKey]);
export const isBuiltInAgentModelRole = Schema.is(BuiltInAgentModelRole);
export type AgentModelRole = typeof AgentModelRole.Type;

export const AgentModelStack = Schema.Struct({
  medium: Schema.optionalKey(ModelSelection),
  high: Schema.optionalKey(ModelSelection),
  ultra: Schema.optionalKey(ModelSelection),
  coding: Schema.optionalKey(ModelSelection),
  debugging: Schema.optionalKey(ModelSelection),
  kernel: Schema.optionalKey(ModelSelection),
  ml: Schema.optionalKey(ModelSelection),
  nano: Schema.optionalKey(ModelSelection),
  small: Schema.optionalKey(ModelSelection),
  large: Schema.optionalKey(ModelSelection),
  xlarge: Schema.optionalKey(ModelSelection),
  max: Schema.optionalKey(ModelSelection),
  design: Schema.optionalKey(ModelSelection),
  agent: Schema.optionalKey(ModelSelection),
  workhorse: Schema.optionalKey(ModelSelection),
  review: Schema.optionalKey(ModelSelection),
  fast: Schema.optionalKey(ModelSelection),
});
export type AgentModelStack = typeof AgentModelStack.Type;

/** A lead works in one project. An orchestrator works across every project and linked machine. */
export const AgentKind = Schema.Literals(["lead", "orchestrator"]);
export type AgentKind = typeof AgentKind.Type;

const agentFields = {
  id: AgentId,
  projectId: ProjectId,
  projectName: Schema.String,
  projectPath: Schema.String,
  name: Schema.String,
  avatar: Schema.optionalKey(BotAvatar),
  purpose: Schema.String,
  primaryThreadId: ThreadId,
  runtime: ThreadRuntime,
  modelSelection: ModelSelection,
  modelStack: AgentModelStack,
  instructionsMd: Schema.String,
  useGlobalContext: Schema.optionalKey(Schema.Boolean),
  checkInIntervalMinutes: Schema.optionalKey(Schema.Number),
  lastCheckInAt: Schema.optionalKey(Schema.String),
  lastSummary: Schema.optionalKey(Schema.String),
  pinned: Schema.Boolean,
  needsAttention: Schema.Boolean,
  activeDelegationCount: Schema.optionalKey(Schema.Number),
  environment: Schema.optionalKey(EnvironmentBinding),
  createdAt: Schema.String,
  updatedAt: Schema.String,
};

/**
 * Linked machines on older releases send `isDefault` for their built-in agent and no `kind`.
 * Their agents become a kind here, so nothing past this boundary reads the flag.
 */
export const Agent = Schema.Struct({
  ...agentFields,
  kind: Schema.optionalKey(AgentKind),
  isDefault: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.decodeTo(Schema.toType(Schema.Struct({ ...agentFields, kind: AgentKind })), {
    decode: SchemaGetter.transform(({ isDefault, kind, ...agent }) => ({
      ...agent,
      kind: kind ?? (isDefault === true ? "orchestrator" : "lead"),
    })),
    encode: SchemaGetter.passthroughSubtype(),
  }),
);
export type Agent = typeof Agent.Type;

export const AgentMemoryCategory = Schema.Literals([
  "fact",
  "decision",
  "convention",
  "context",
  "issue",
  "pr",
]);
export type AgentMemoryCategory = typeof AgentMemoryCategory.Type;

export const AgentMemorySource = Schema.Literals(["user", "agent", "checkin"]);
export type AgentMemorySource = typeof AgentMemorySource.Type;

export const AgentMemory = Schema.Struct({
  id: AgentMemoryId,
  agentId: AgentId,
  category: AgentMemoryCategory,
  title: Schema.String,
  content: Schema.String,
  pinned: Schema.Boolean,
  source: AgentMemorySource,
  lastAccessedAt: Schema.optionalKey(Schema.String),
  hitCount: Schema.optionalKey(Schema.Number),
  supersedesId: Schema.optionalKey(AgentMemoryId),
  supersededAt: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type AgentMemory = typeof AgentMemory.Type;

export const AgentDelegationKind = Schema.Literals(["task", "pr", "review", "issue"]);
export type AgentDelegationKind = typeof AgentDelegationKind.Type;

export const AgentDelegationStatus = Schema.Literals([
  "queued",
  "running",
  "waiting_parent",
  "needs_review",
  "completed",
  "failed",
  "canceled",
]);
export type AgentDelegationStatus = typeof AgentDelegationStatus.Type;

export const ACTIVE_DELEGATION_STATUSES = [
  "queued",
  "running",
  "waiting_parent",
] as const satisfies ReadonlyArray<AgentDelegationStatus>;

export const isActiveDelegationStatus = (status: string): boolean =>
  (ACTIVE_DELEGATION_STATUSES as ReadonlyArray<string>).includes(status);

export const WorkerLimit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }));
export const UpdateWorkerSettings = Schema.Struct({ maxWorkers: Schema.NullOr(WorkerLimit) });
export const WorkerSettings = Schema.Struct({
  ...UpdateWorkerSettings.fields,
  defaultMaxWorkers: WorkerLimit,
  automaticLimit: Schema.NullOr(WorkerLimit),
});
export type WorkerSettings = typeof WorkerSettings.Type;
export const QueueReason = Schema.Literals(["cap", "cpu", "memory", "restart"]);
export type QueueReason = typeof QueueReason.Type;
export const WorkerQueue = Schema.Struct({ position: Schema.Int, reason: QueueReason });
export type WorkerQueue = typeof WorkerQueue.Type;
/** Models a worker could not run on. With a `size` it may still move to another tier's seat. */
export const ModelFallback = Schema.Struct({
  size: Schema.optionalKey(ModelTierSize),
  effort: Schema.optionalKey(EffortLevel),
  ruledOut: Schema.Array(
    Schema.Struct({ providerId: ProviderId, model: Schema.String, reason: Schema.String }),
  ),
});
export type ModelFallback = typeof ModelFallback.Type;

export const AgentDelegation = Schema.Struct({
  queue: Schema.optionalKey(WorkerQueue),
  starting: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  id: AgentDelegationId,
  agentId: Schema.optionalKey(AgentId),
  parentThreadId: ThreadId,
  childThreadId: ThreadId,
  key: Schema.optionalKey(Schema.String),
  link: Schema.optionalKey(Schema.String),
  role: AgentModelRole,
  kind: AgentDelegationKind,
  title: Schema.String,
  brief: Schema.String,
  modelSelection: ModelSelection,
  modelFallback: Schema.optionalKey(ModelFallback),
  status: AgentDelegationStatus,
  bounceCount: Schema.Number,
  maxBounces: Schema.Number,
  issueId: Schema.optionalKey(AgentIssueId),
  prUrl: Schema.optionalKey(Schema.String),
  resultSummary: Schema.optionalKey(Schema.String),
  parentNotifiedAt: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  completedAt: Schema.optionalKey(Schema.String),
  remote: Schema.optionalKey(RemoteWorkerRef),
});
export type AgentDelegation = typeof AgentDelegation.Type;

export const AgentDelegationQuestionKind = Schema.Literals([
  "missing_context",
  "test_failure",
  "unexpected_error",
  "plan_conflict",
  "other",
]);
export type AgentDelegationQuestionKind = typeof AgentDelegationQuestionKind.Type;

export const AgentDelegationQuestionStatus = Schema.Literals([
  "pending",
  "answered",
  "failed",
  "canceled",
]);
export type AgentDelegationQuestionStatus = typeof AgentDelegationQuestionStatus.Type;

export const AgentDelegationQuestion = Schema.Struct({
  id: AgentDelegationQuestionId,
  delegationId: AgentDelegationId,
  agentId: Schema.optionalKey(AgentId),
  childThreadId: ThreadId,
  parentThreadId: ThreadId,
  parentTurnId: Schema.optionalKey(TurnId),
  kind: AgentDelegationQuestionKind,
  question: Schema.String,
  attempted: Schema.optionalKey(Schema.String),
  context: Schema.optionalKey(Schema.String),
  status: AgentDelegationQuestionStatus,
  answer: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  bounceNumber: Schema.Number,
  createdAt: Schema.String,
  answeredAt: Schema.optionalKey(Schema.String),
});
export type AgentDelegationQuestion = typeof AgentDelegationQuestion.Type;

export const AskDelegationParentInput = Schema.Struct({
  kind: Schema.optionalKey(AgentDelegationQuestionKind),
  question: BoundedQuestion,
  attempted: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_000))),
  context: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8_000))),
});
export type AskDelegationParentInput = typeof AskDelegationParentInput.Type;

export const MessageDelegationInput = Schema.Struct({
  message: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32_000)),
});
export type MessageDelegationInput = typeof MessageDelegationInput.Type;

export const AgentCheckIn = Schema.Struct({
  id: AgentCheckInId,
  agentId: AgentId,
  summary: Schema.String,
  activeDelegations: Schema.Number,
  openPrs: Schema.Number,
  openIssues: Schema.Number,
  createdAt: Schema.String,
});
export type AgentCheckIn = typeof AgentCheckIn.Type;

export const AgentDetail = Schema.Struct({
  agent: Agent,
  primaryThread: ThreadDetail,
  memories: Schema.Array(AgentMemory),
  issues: Schema.Array(AgentIssue),
  delegations: Schema.Array(AgentDelegation),
  checkIns: Schema.Array(AgentCheckIn),
});
export type AgentDetail = typeof AgentDetail.Type;

export const CreateAgentInput = Schema.Struct({
  /** Omitted, it is a lead. An orchestrator takes no project, path, environment or runtime. */
  kind: Schema.optionalKey(AgentKind),
  projectId: Schema.optionalKey(ProjectId),
  path: Schema.optionalKey(NonEmpty),
  name: NonEmpty,
  avatar: Schema.optionalKey(BotAvatar),
  purpose: Schema.optionalKey(Schema.String),
  runtime: Schema.optionalKey(ThreadRuntime),
  modelSelection: Schema.optionalKey(ModelSelection),
  modelStack: Schema.optionalKey(AgentModelStack),
  instructionsMd: Schema.optionalKey(Schema.String),
  useGlobalContext: Schema.optionalKey(Schema.Boolean),
  checkInIntervalMinutes: Schema.optionalKey(Schema.Number),
  startOnboarding: Schema.optionalKey(Schema.Boolean),
  environmentId: Schema.optionalKey(EnvironmentChoice),
  /** Repeat it to retry a create on a linked machine without making a second agent there. */
  requestId: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 200))),
});
export type CreateAgentInput = typeof CreateAgentInput.Type;

export const UpdateAgentInput = Schema.Struct({
  name: Schema.optionalKey(NonEmpty),
  avatar: Schema.optionalKey(BotAvatar),
  purpose: Schema.optionalKey(Schema.String),
  runtime: Schema.optionalKey(ThreadRuntime),
  modelSelection: Schema.optionalKey(ModelSelection),
  modelStack: Schema.optionalKey(AgentModelStack),
  instructionsMd: Schema.optionalKey(Schema.String),
  useGlobalContext: Schema.optionalKey(Schema.Boolean),
  checkInIntervalMinutes: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  pinned: Schema.optionalKey(Schema.Boolean),
  needsAttention: Schema.optionalKey(Schema.Boolean),
});
export type UpdateAgentInput = typeof UpdateAgentInput.Type;

export const CreateMemoryInput = Schema.Struct({
  category: AgentMemoryCategory,
  title: NonEmpty,
  content: NonEmpty,
  pinned: Schema.optionalKey(Schema.Boolean),
  source: Schema.optionalKey(AgentMemorySource),
  supersedes: Schema.optionalKey(Schema.Array(AgentMemoryId)),
});
export type CreateMemoryInput = typeof CreateMemoryInput.Type;

export const UpdateMemoryInput = Schema.Struct({
  category: Schema.optionalKey(AgentMemoryCategory),
  title: Schema.optionalKey(NonEmpty),
  content: Schema.optionalKey(NonEmpty),
  pinned: Schema.optionalKey(Schema.Boolean),
});
export type UpdateMemoryInput = typeof UpdateMemoryInput.Type;

export const DelegateAgentTaskInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  role: AgentModelRole,
  kind: AgentDelegationKind,
  title: NonEmpty,
  brief: NonEmpty,
  runtime: Schema.optionalKey(ThreadRuntime),
  runtimeMode: Schema.optionalKey(WorkerRuntimeMode),
  branch: Schema.optionalKey(NonEmpty),
  headBranch: Schema.optionalKey(NonEmpty),
  shareWorktreeWith: Schema.optionalKey(NonEmpty),
  issueId: Schema.optionalKey(AgentIssueId),
  allowSecondWorker: Schema.optionalKey(Schema.Boolean),
  providerId: Schema.optionalKey(ProviderId),
  model: Schema.optionalKey(NonEmpty),
  modelSelection: Schema.optionalKey(ModelSelection),
  effort: Schema.optionalKey(EffortLevel),
  helperModels: ModelSelection.fields.helperModels,
  maxBounces: Schema.optionalKey(
    Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 10 })),
  ),
});
export type DelegateAgentTaskInput = typeof DelegateAgentTaskInput.Type;

export const CreateThreadDelegationInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  title: NonEmpty,
  brief: NonEmpty,
  kind: Schema.optionalKey(AgentDelegationKind),
  role: Schema.optionalKey(AgentModelRole),
  runtime: Schema.optionalKey(ThreadRuntime),
  runtimeMode: Schema.optionalKey(WorkerRuntimeMode),
  providerId: Schema.optionalKey(ProviderId),
  model: Schema.optionalKey(NonEmpty),
  effort: Schema.optionalKey(EffortLevel),
  modelSelection: Schema.optionalKey(ModelSelection),
  helperModels: ModelSelection.fields.helperModels,
  branch: Schema.optionalKey(NonEmpty),
  headBranch: Schema.optionalKey(NonEmpty),
  shareWorktreeWith: Schema.optionalKey(NonEmpty),
  issueId: Schema.optionalKey(AgentIssueId),
  allowSecondWorker: Schema.optionalKey(Schema.Boolean),
  maxBounces: Schema.optionalKey(
    Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 10 })),
  ),
});
export type CreateThreadDelegationInput = typeof CreateThreadDelegationInput.Type;

export const CrewApproval = Schema.Struct({
  approval: PendingApproval,
  delegationId: AgentDelegationId,
  childThreadId: ThreadId,
  key: Schema.optionalKey(Schema.String),
  title: Schema.String,
});
export type CrewApproval = typeof CrewApproval.Type;

export const DelegationLink = Schema.Struct({
  queue: Schema.optionalKey(WorkerQueue),
  starting: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  delegationId: AgentDelegationId,
  parentThreadId: ThreadId,
  childThreadId: ThreadId,
  status: AgentDelegationStatus,
  key: Schema.optionalKey(Schema.String),
  title: Schema.String,
  role: AgentModelRole,
  providerId: ProviderId,
  model: Schema.String,
  remote: Schema.optionalKey(RemoteWorkerRef),
});
export type DelegationLink = typeof DelegationLink.Type;

export const AssignAgentIssueInput = Schema.Struct({
  mode: Schema.optionalKey(Schema.Literals(["pr", "agent"])),
  agentId: Schema.optionalKey(AgentId),
  role: Schema.optionalKey(AgentModelRole),
  runtime: Schema.optionalKey(ThreadRuntime),
  brief: Schema.optionalKey(Schema.String),
  modelSelection: Schema.optionalKey(ModelSelection),
  allowSecondWorker: Schema.optionalKey(Schema.Boolean),
});
export type AssignAgentIssueInput = typeof AssignAgentIssueInput.Type;

export const AssignAgentIssueResult = Schema.Union([
  Schema.Struct({
    mode: Schema.Literals(["pr"]),
    issue: AgentIssue,
    delegation: AgentDelegation,
  }),
  Schema.Struct({
    mode: Schema.Literals(["agent"]),
    issue: AgentIssue,
    turn: ThreadTurn,
  }),
]);
export type AssignAgentIssueResult = typeof AssignAgentIssueResult.Type;

export const TriggerCheckInInput = Schema.Struct({
  focus: Schema.optionalKey(Schema.String),
  promptAgent: Schema.optionalKey(Schema.Boolean),
});
export type TriggerCheckInInput = typeof TriggerCheckInInput.Type;

export const SetupAgentStartInput = Schema.Struct({
  instructions: Schema.optionalKey(Schema.String),
});
export type SetupAgentStartInput = typeof SetupAgentStartInput.Type;

export const MoveAgentEnvironmentResult = Schema.Struct({
  agent: Agent,
  thread: Thread,
  handoff: EnvironmentHandoff,
});
export type MoveAgentEnvironmentResult = typeof MoveAgentEnvironmentResult.Type;

export const PromoteThreadToAgentInput = Schema.Struct({
  name: Schema.optionalKey(Schema.Trim.check(Schema.isNonEmpty(), Schema.isMaxLength(120))),
  purpose: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(400))),
  seedFromHistory: Schema.optionalKey(Schema.Boolean),
});
export type PromoteThreadToAgentInput = typeof PromoteThreadToAgentInput.Type;

export const PromoteThreadSeedSource = Schema.Literals(["model", "fallback", "none"]);
export type PromoteThreadSeedSource = typeof PromoteThreadSeedSource.Type;

export const PromoteThreadToAgentResult = Schema.Struct({
  agent: Agent,
  seededMemories: Schema.Array(AgentMemory),
  seedSource: PromoteThreadSeedSource,
});
export type PromoteThreadToAgentResult = typeof PromoteThreadToAgentResult.Type;
