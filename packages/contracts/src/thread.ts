import { ActivityId, ApprovalId, ProjectId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import {
  EnvironmentBinding,
  EnvironmentChoice,
  EnvironmentHandoff,
  PendingEnvironmentMove,
} from "./environment.ts";
import { PromptChips } from "./promptChips.ts";
import { InteractionMode, ModelSelection, RuntimeMode } from "./provider.ts";
import { AssistantAttachment, ThreadAttachment } from "./threadAttachments.ts";
import { ThreadVisualization } from "./viz.ts";

export const ThreadRuntime = Schema.Literals(["local", "worktree"]);
export type ThreadRuntime = typeof ThreadRuntime.Type;

export const Project = Schema.Struct({
  id: ProjectId,
  name: Schema.String,
  path: Schema.String,
  isGitRepo: Schema.Boolean,
  /** The managed "No project" folder threads use when no code folder is picked. */
  isScratch: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  defaultBranch: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  lastMessage: Schema.optionalKey(Schema.String),
  lastActivityAt: Schema.optionalKey(Schema.String),
  worktreeSetupScript: Schema.optionalKey(Schema.String),
  threadCode: Schema.optionalKey(Schema.String),
  environment: Schema.optionalKey(EnvironmentBinding),
  /** Set when the project has no linked machine and its folder isn't on this server's disk. */
  folderMissing: Schema.optionalKey(Schema.Literal(true)),
});
export type Project = typeof Project.Type;

const ProjectThreadCode = Schema.String.check(
  Schema.isPattern(/^[A-Z0-9]{2,8}$/, {
    message: "Thread code must be 2–8 uppercase letters or digits (A–Z, 0–9).",
  }),
);

export const GitBranchInfo = Schema.Struct({
  name: Schema.String,
  isCurrent: Schema.Boolean,
  isDefault: Schema.Boolean,
  isWorktree: Schema.Boolean,
});
export type GitBranchInfo = typeof GitBranchInfo.Type;

export const DirectoryEntry = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  isGitRepo: Schema.Boolean,
  kind: Schema.optionalKey(Schema.Literals(["directory", "file"])),
});
export type DirectoryEntry = typeof DirectoryEntry.Type;

export const DirectoryListing = Schema.Struct({
  path: Schema.String,
  parentPath: Schema.NullOr(Schema.String),
  entries: Schema.Array(DirectoryEntry),
});
export type DirectoryListing = typeof DirectoryListing.Type;

const ThreadStatusIdle = Schema.Struct({
  kind: Schema.Literals(["idle"]),
});

const ThreadStatusRunning = Schema.Struct({
  kind: Schema.Literals(["running"]),
  startedAt: Schema.String,
  phase: Schema.Literals(["thinking", "working"]),
});

const ThreadStatusNeedsInput = Schema.Struct({
  kind: Schema.Literals(["needs-input"]),
  approvalId: ApprovalId,
});

const ThreadStatusError = Schema.Struct({
  kind: Schema.Literals(["error"]),
  message: Schema.String,
});

export const ThreadStatus = Schema.Union([
  ThreadStatusIdle,
  ThreadStatusRunning,
  ThreadStatusNeedsInput,
  ThreadStatusError,
]);
export type ThreadStatus = typeof ThreadStatus.Type;

export const CONTEXT_BREAKDOWN_KEYS = [
  "system",
  "tools",
  "rules",
  "skills",
  "mcp",
  "environment",
  "conversation",
  "unattributed",
] as const;
export type ContextBreakdownKey = (typeof CONTEXT_BREAKDOWN_KEYS)[number];

const contextFields = {
  system: Schema.Number,
  tools: Schema.Number,
  rules: Schema.Number,
  skills: Schema.Number,
  mcp: Schema.Number,
  environment: Schema.Number,
  conversation: Schema.Number,
};

/** Where a session's context tokens went. The buckets sum to the turn's context occupancy. */
export const ContextBreakdown = Schema.Struct({
  ...contextFields,
  unattributed: Schema.optionalKey(Schema.Number),
}).pipe(
  Schema.decodeTo(Schema.Struct({ ...contextFields, unattributed: Schema.Number }), {
    // Older machines counted all unknown context as system tokens.
    decode: SchemaGetter.transform(({ unattributed, ...fields }) =>
      unattributed === undefined
        ? { ...fields, system: 0, unattributed: fields.system }
        : { ...fields, unattributed },
    ),
    encode: SchemaGetter.passthroughSubtype(),
  }),
);
export type ContextBreakdown = typeof ContextBreakdown.Type;

export const TurnUsage = Schema.Struct({
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadTokens: Schema.optionalKey(Schema.Number),
  cacheCreationTokens: Schema.optionalKey(Schema.Number),
  contextWindowTokens: Schema.optionalKey(Schema.Number),
  /** Context the turn's first request held, before any tool output joined it. */
  startContextTokens: Schema.optionalKey(Schema.Number),
  contextBreakdown: Schema.optionalKey(ContextBreakdown),
});
export type TurnUsage = typeof TurnUsage.Type;

export const Thread = Schema.Struct({
  id: ThreadId,
  worker: Schema.optionalKey(Schema.Struct({ parentThreadId: ThreadId, title: Schema.String })),
  projectId: ProjectId,
  projectName: Schema.String,
  title: Schema.String,
  runtime: ThreadRuntime,
  branch: Schema.String,
  worktreePath: Schema.optionalKey(Schema.String),
  cwd: Schema.String,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: InteractionMode,
  status: ThreadStatus,
  costUsd: Schema.optionalKey(Schema.Number),
  settledAt: Schema.optionalKey(Schema.String),
  pinnedAt: Schema.optionalKey(Schema.String),
  snoozedUntil: Schema.optionalKey(Schema.String),
  archivedAt: Schema.optionalKey(Schema.String),
  unreadAt: Schema.optionalKey(Schema.String),
  providerSessionId: Schema.optionalKey(Schema.String),
  sessionEpoch: Schema.optionalKey(Schema.Number),
  activeSummary: Schema.optionalKey(Schema.String),
  lastUsage: Schema.optionalKey(TurnUsage),
  compactAtTokens: Schema.optionalKey(Schema.Number),
  environment: Schema.optionalKey(EnvironmentBinding),
  /** Absent when no move waits for the running turn to end. */
  pendingEnvironmentMove: Schema.optionalKey(PendingEnvironmentMove),
  remoteThreadId: Schema.optionalKey(ThreadId),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type Thread = typeof Thread.Type;

export const ActivityKind = Schema.Literals([
  "thinking",
  "command",
  "file",
  "search",
  "tool",
  "compaction",
  "error",
]);
export type ActivityKind = typeof ActivityKind.Type;

export const ActivityStatus = Schema.Literals(["running", "completed", "failed"]);
export type ActivityStatus = typeof ActivityStatus.Type;

export const ActivityItem = Schema.Struct({
  id: ActivityId,
  turnId: TurnId,
  threadId: ThreadId,
  kind: ActivityKind,
  label: Schema.String,
  activeLabel: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  status: ActivityStatus,
  startedAt: Schema.String,
  completedAt: Schema.optionalKey(Schema.String),
  durationMs: Schema.optionalKey(Schema.Number),
});
export type ActivityItem = typeof ActivityItem.Type;

export const ApprovalOption = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  description: Schema.optionalKey(Schema.String),
});
export type ApprovalOption = typeof ApprovalOption.Type;

export const UserInputQuestion = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  header: Schema.optionalKey(Schema.String),
  question: Schema.String.check(Schema.isMinLength(1)),
  options: Schema.Array(ApprovalOption),
  multiSelect: Schema.optionalKey(Schema.Boolean),
  allowCustom: Schema.optionalKey(Schema.Boolean),
});
export type UserInputQuestion = typeof UserInputQuestion.Type;

export const UserInputAnswerValue = Schema.Union([Schema.String, Schema.Array(Schema.String)]);
export type UserInputAnswerValue = typeof UserInputAnswerValue.Type;

export const UserInputAnswers = Schema.Record(Schema.String, UserInputAnswerValue);
export type UserInputAnswers = typeof UserInputAnswers.Type;

export const PendingApproval = Schema.Struct({
  assistantMessageOffset: Schema.optionalKey(Schema.Number),
  id: ApprovalId,
  threadId: ThreadId,
  turnId: TurnId,
  kind: Schema.Literals(["permission", "question"]),
  title: Schema.String,
  description: Schema.optionalKey(Schema.String),
  command: Schema.optionalKey(Schema.String),
  options: Schema.Array(ApprovalOption),
  questions: Schema.optionalKey(Schema.Array(UserInputQuestion)),
  status: Schema.Literals(["pending", "resolved"]),
  selectedOptionId: Schema.optionalKey(Schema.String),
  answers: Schema.optionalKey(UserInputAnswers),
  dismissed: Schema.optionalKey(Schema.Boolean),
  createdAt: Schema.String,
});
export type PendingApproval = typeof PendingApproval.Type;

export const TurnStatus = Schema.Literals(["running", "completed", "failed", "interrupted"]);
export type TurnStatus = typeof TurnStatus.Type;

export const TurnOrigin = Schema.Literals(["user", "system", "agent", "bounce", "checkin"]);
export type TurnOrigin = typeof TurnOrigin.Type;

export const ThreadTurn = Schema.Struct({
  id: TurnId,
  threadId: ThreadId,
  origin: Schema.optionalKey(TurnOrigin),
  sessionEpoch: Schema.optionalKey(Schema.Number),
  userMessage: Schema.String,
  promptChips: Schema.optionalKey(PromptChips),
  assistantMessage: Schema.String,
  userNote: Schema.optionalKey(Schema.String),
  thinkingText: Schema.String,
  status: TurnStatus,
  startedAt: Schema.String,
  completedAt: Schema.optionalKey(Schema.String),
  durationMs: Schema.optionalKey(Schema.Number),
  costUsd: Schema.optionalKey(Schema.Number),
  usage: Schema.optionalKey(TurnUsage),
  error: Schema.optionalKey(Schema.String),
  modelSelection: ModelSelection,
  attachments: Schema.optionalKey(Schema.Array(ThreadAttachment)),
  assistantAttachments: Schema.optionalKey(Schema.Array(AssistantAttachment)),
  activities: Schema.Array(ActivityItem),
  approvals: Schema.Array(PendingApproval),
});
export type ThreadTurn = typeof ThreadTurn.Type;

export const CheckpointFiles = Schema.Array(
  Schema.Struct({
    path: Schema.String,
    insertions: Schema.Number,
    deletions: Schema.Number,
  }),
);

export const ThreadCheckpoint = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  turnId: Schema.optionalKey(TurnId),
  ordinal: Schema.Number,
  ref: Schema.String,
  commitOid: Schema.String,
  files: Schema.optionalKey(CheckpointFiles),
  filesChanged: Schema.Number,
  insertions: Schema.Number,
  deletions: Schema.Number,
  createdAt: Schema.String,
});
export type ThreadCheckpoint = typeof ThreadCheckpoint.Type;

export const QueuedTurnStatus = Schema.Literals(["queued", "promoted", "canceled"]);
export type QueuedTurnStatus = typeof QueuedTurnStatus.Type;

export const QueuedTurn = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  prompt: Schema.String,
  attachments: Schema.optionalKey(Schema.Array(ThreadAttachment)),
  promptChips: Schema.optionalKey(PromptChips),
  modelSelection: Schema.optionalKey(ModelSelection),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  interactionMode: Schema.optionalKey(InteractionMode),
  origin: Schema.optionalKey(TurnOrigin),
  position: Schema.Number,
  status: QueuedTurnStatus,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type QueuedTurn = typeof QueuedTurn.Type;

export const ThreadDetail = Schema.Struct({
  thread: Thread,
  turns: Schema.Array(ThreadTurn),
  checkpoints: Schema.optionalKey(Schema.Array(ThreadCheckpoint)),
  queuedTurns: Schema.optionalKey(Schema.Array(QueuedTurn)),
  visualizations: Schema.optionalKey(Schema.Array(ThreadVisualization)),
  environmentHandoffs: Schema.optionalKey(Schema.Array(EnvironmentHandoff)),
});
export type ThreadDetail = typeof ThreadDetail.Type;

export const CreateProjectInput = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1)),
  name: Schema.optionalKey(Schema.String),
  environmentId: Schema.optionalKey(EnvironmentChoice),
  createIfMissing: Schema.optionalKey(Schema.Boolean),
});
export type CreateProjectInput = typeof CreateProjectInput.Type;

export const EnsureScratchProjectInput = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentChoice),
});
export type EnsureScratchProjectInput = typeof EnsureScratchProjectInput.Type;

export const SCRATCH_PROJECT_NAME = "No project";

export const UpdateProjectInput = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(200))),
  worktreeSetupScript: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(20_000))),
  ),
  threadCode: Schema.optionalKey(Schema.NullOr(ProjectThreadCode)),
});
export type UpdateProjectInput = typeof UpdateProjectInput.Type;

const requirePromptOrAttachment = Schema.makeFilter(
  (input: {
    readonly prompt: string;
    readonly attachments?: ReadonlyArray<ThreadAttachment> | undefined;
  }) =>
    input.prompt.length > 0 ||
    (input.attachments?.length ?? 0) > 0 ||
    "Enter a message or attach a file.",
);

export const CreateThreadInput = Schema.Struct({
  projectId: ProjectId,
  prompt: Schema.String,
  title: Schema.optionalKey(Schema.String),
  runtime: ThreadRuntime,
  branch: Schema.String.check(Schema.isMinLength(1)),
  modelSelection: ModelSelection,
  runtimeMode: Schema.optionalKey(RuntimeMode),
  interactionMode: Schema.optionalKey(InteractionMode),
  attachments: Schema.optionalKey(Schema.Array(ThreadAttachment)),
  promptChips: Schema.optionalKey(PromptChips),
  worktreePath: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  worktreeBranch: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  startFromOrigin: Schema.optionalKey(Schema.Boolean),
  compactAtTokens: Schema.optionalKey(Schema.Number),
  environmentId: Schema.optionalKey(EnvironmentChoice),
}).check(requirePromptOrAttachment);
export type CreateThreadInput = typeof CreateThreadInput.Type;

export const SendTurnMode = Schema.Literals(["auto", "steer", "queue"]);
export type SendTurnMode = typeof SendTurnMode.Type;

export const SendTurnInput = Schema.Struct({
  prompt: Schema.String,
  mode: Schema.optionalKey(SendTurnMode),
  modelSelection: Schema.optionalKey(ModelSelection),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  interactionMode: Schema.optionalKey(InteractionMode),
  attachments: Schema.optionalKey(Schema.Array(ThreadAttachment)),
  promptChips: Schema.optionalKey(PromptChips),
}).check(requirePromptOrAttachment);
export type SendTurnInput = typeof SendTurnInput.Type;

export const SendTurnResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("started"),
    turn: ThreadTurn,
  }),
  Schema.Struct({
    kind: Schema.Literal("steered"),
    turn: ThreadTurn,
  }),
  Schema.Struct({
    kind: Schema.Literal("queued"),
    queuedTurn: QueuedTurn,
  }),
]);
export type SendTurnResult = typeof SendTurnResult.Type;

export const EditQueuedTurnInput = Schema.Struct({
  prompt: Schema.String,
  attachments: Schema.optionalKey(Schema.Array(ThreadAttachment)),
}).check(requirePromptOrAttachment);
export type EditQueuedTurnInput = typeof EditQueuedTurnInput.Type;

export const RewindThreadInput = Schema.Struct({
  checkpointOrdinal: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  restoreFiles: Schema.Boolean,
});
export type RewindThreadInput = typeof RewindThreadInput.Type;

export const RewindThreadResult = Schema.Struct({
  thread: Thread,
  turns: Schema.Array(ThreadTurn),
  checkpoints: Schema.Array(ThreadCheckpoint),
  restoredPrompt: Schema.String,
  restoredAttachments: Schema.Array(ThreadAttachment),
  filesRestored: Schema.Boolean,
});
export type RewindThreadResult = typeof RewindThreadResult.Type;

export const WorkingTreeDiff = Schema.Struct({
  filesChanged: Schema.Number,
  insertions: Schema.Number,
  deletions: Schema.Number,
});
export type WorkingTreeDiff = typeof WorkingTreeDiff.Type;

export const RewindPreflight = Schema.Struct({
  checkoutSharedWith: Schema.NullOr(Schema.Struct({ id: ThreadId, title: Schema.String })),
  /** What restoring the requested checkpoint would change; null without an ordinal or when Git cannot compare. */
  workingTreeDiff: Schema.NullOr(WorkingTreeDiff),
  /** Whether restoring would discard edits no checkpointed turn made, such as hand edits. */
  hasUncheckpointedEdits: Schema.Boolean,
});
export type RewindPreflight = typeof RewindPreflight.Type;

export const SettleThreadInput = Schema.Struct({
  settled: Schema.Boolean,
});
export type SettleThreadInput = typeof SettleThreadInput.Type;

export const THREAD_TITLE_MAX_LENGTH = 72;

export const RenameThreadInput = Schema.Struct({
  title: Schema.Trim.check(Schema.isNonEmpty(), Schema.isMaxLength(THREAD_TITLE_MAX_LENGTH)),
});
export type RenameThreadInput = typeof RenameThreadInput.Type;

export const UpdateThreadInput = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  runtime: Schema.optionalKey(ThreadRuntime),
  branch: Schema.optionalKey(Schema.String),
  modelSelection: Schema.optionalKey(ModelSelection),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  interactionMode: Schema.optionalKey(InteractionMode),
  compactAtTokens: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  worktreePath: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  startFromOrigin: Schema.optionalKey(Schema.Boolean),
});
export type UpdateThreadInput = typeof UpdateThreadInput.Type;

export const RespondApprovalInput = Schema.Struct({
  optionId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  customText: Schema.optionalKey(Schema.String),
  answers: Schema.optionalKey(UserInputAnswers),
  dismissed: Schema.optionalKey(Schema.Boolean),
});
export type RespondApprovalInput = typeof RespondApprovalInput.Type;

export const CompactThreadInput = Schema.Struct({
  focus: Schema.optionalKey(Schema.String),
});
export type CompactThreadInput = typeof CompactThreadInput.Type;

export const CompactThreadResult = Schema.Struct({
  thread: Thread,
  summary: Schema.String,
  sessionEpoch: Schema.Number,
});
export type CompactThreadResult = typeof CompactThreadResult.Type;
