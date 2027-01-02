import type {
  CompactThreadInput,
  ClearThreadResult,
  CompactThreadResult,
  CreateThreadInput,
  EditQueuedTurnInput,
  EnvironmentBinding,
  EnvironmentMovePreview,
  MoveEnvironmentInput,
  MoveThreadEnvironmentResult,
  QueueEnvironmentMoveInput,
  QueueEnvironmentMoveResult,
  QueuedTurn,
  RespondApprovalInput,
  RewindPreflight,
  RewindThreadInput,
  RewindThreadResult,
  SendTurnInput,
  SendTurnResult,
  Thread,
  ThreadDetail,
  ThreadLive,
  ThreadTurn,
  ThreadVisualization,
  TurnRouting,
  TurnOrigin,
  UpdateThreadInput,
  UserInputAnswers,
} from "@scuttle/contracts";
import type { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { EnvironmentMoveError, ThreadHost } from "./environment/remote/threadHost.ts";
import type { RunGovernor } from "./governance/runGovernor.ts";
import type { ThreadArchivedFilter, ThreadHistoryRole } from "./threadHistoryFilters.ts";

export class ThreadServiceError extends Schema.TaggedError<ThreadServiceError>()(
  "ThreadServiceError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

interface AskUserOptionInput {
  readonly label: string;
  readonly description?: string | undefined;
}

export interface AskUserQuestionInput {
  readonly id?: string | undefined;
  readonly header?: string | undefined;
  readonly question: string;
  readonly options: ReadonlyArray<AskUserOptionInput>;
  readonly multiSelect?: boolean | undefined;
  readonly allowCustom?: boolean | undefined;
}

export interface AskUserInput {
  readonly title?: string | undefined;
  readonly questions: ReadonlyArray<AskUserQuestionInput>;
}

export type AskUserResult =
  | { readonly status: "asked"; readonly next: string }
  | {
      readonly answered: boolean;
      readonly dismissed: boolean;
      readonly answers: UserInputAnswers;
    };

export interface ThreadListPageOptions {
  readonly projectId?: string | undefined;
  readonly limit: number;
  readonly cursor?: string | undefined;
  readonly since?: string | undefined;
  readonly until?: string | undefined;
  readonly threadRole?: ThreadHistoryRole | undefined;
  readonly agentId?: string | undefined;
  readonly archived?: ThreadArchivedFilter | undefined;
  readonly query?: string | undefined;
}

export interface ThreadListPageResult {
  readonly threads: ReadonlyArray<Thread & { readonly turnCount: number }>;
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface ThreadTurnWindowResult {
  readonly thread: Thread;
  readonly turns: ReadonlyArray<ThreadTurn & { readonly position?: number }>;
  readonly toolActivityCounts: ReadonlyMap<string, number>;
  readonly totalTurns?: number;
  readonly hasMore?: boolean;
  readonly earlierPosition?: number | null;
  readonly nextPosition?: number | null;
}

/** Whether an automated turn could start now, or why it has to wait. */
export type TurnState = "free" | "busy" | "moving";

export interface ThreadServiceShape {
  readonly localThreadHost: ThreadHost;
  /** Finishes the moves that stopped halfway because the other machine didn't answer. */
  readonly settleHandoffs: () => Effect.Effect<void>;
  readonly list: () => Effect.Effect<ReadonlyArray<Thread>>;
  readonly listPage: (options: {
    readonly projectId?: string | undefined;
    readonly limit: number;
  }) => Effect.Effect<ReadonlyArray<Thread>>;
  readonly listHistoryPage?: (
    options: ThreadListPageOptions,
  ) => Effect.Effect<ThreadListPageResult>;
  readonly listLive: () => Effect.Effect<ReadonlyArray<ThreadLive>>;
  readonly hasActiveRuns: () => Effect.Effect<boolean>;
  readonly turnState: (threadId: ThreadId) => TurnState;
  /** The thread row alone, for callers that need its cwd or project but not its turns. */
  readonly get: (threadId: ThreadId) => Effect.Effect<Thread, ThreadServiceError>;
  readonly getDetail: (threadId: ThreadId) => Effect.Effect<ThreadDetail, ThreadServiceError>;
  /** Only the newest turns, so reading a long thread never loads its whole history. */
  readonly readTurnWindow: (
    threadId: ThreadId,
    options: {
      readonly turnLimit: number;
      readonly includeActivities: boolean;
      readonly beforePosition?: number | undefined;
      readonly afterPosition?: number | undefined;
      readonly turnId?: string | undefined;
    },
  ) => Effect.Effect<ThreadTurnWindowResult, ThreadServiceError>;
  readonly create: (input: CreateThreadInput) => Effect.Effect<ThreadDetail, ThreadServiceError>;
  readonly createIdle: (input: {
    readonly projectId: CreateThreadInput["projectId"];
    readonly title: string;
    readonly runtime: CreateThreadInput["runtime"];
    readonly branch: string;
    readonly modelSelection: CreateThreadInput["modelSelection"];
    readonly runtimeMode?: CreateThreadInput["runtimeMode"];
    readonly interactionMode?: CreateThreadInput["interactionMode"];
    readonly plannedWorktree?: import("./worktree/worktreeInputs.ts").PlannedLocation | undefined;
    readonly setupWorktree?: boolean;
    readonly requireBase?: boolean | undefined;
    readonly headBranch?: string | undefined;
    readonly worktreePath?: string | undefined;
    readonly environment?: EnvironmentBinding | null;
    readonly spawned?: boolean;
  }) => Effect.Effect<Thread, ThreadServiceError>;
  readonly sendTurn: (
    threadId: ThreadId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) => Effect.Effect<ThreadTurn, ThreadServiceError>;
  readonly dispatchTurn: (
    threadId: ThreadId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin; readonly routing?: TurnRouting },
  ) => Effect.Effect<SendTurnResult, ThreadServiceError>;
  readonly interrupt: (
    threadId: ThreadId,
    expectedTurnId?: TurnId,
  ) => Effect.Effect<void, ThreadServiceError>;
  readonly settle: (
    threadId: ThreadId,
    settled: boolean,
  ) => Effect.Effect<Thread, ThreadServiceError>;
  readonly clear: (threadId: ThreadId) => Effect.Effect<ClearThreadResult, ThreadServiceError>;
  readonly compact: (
    threadId: ThreadId,
    input?: CompactThreadInput,
  ) => Effect.Effect<CompactThreadResult, ThreadServiceError>;
  readonly moveEnvironment: (
    threadId: ThreadId,
    input: MoveEnvironmentInput,
  ) => Effect.Effect<MoveThreadEnvironmentResult, EnvironmentMoveError>;
  readonly previewEnvironmentMove: (
    threadId: ThreadId,
  ) => Effect.Effect<EnvironmentMovePreview, EnvironmentMoveError>;
  readonly queueEnvironmentMove: (
    threadId: ThreadId,
    input: QueueEnvironmentMoveInput,
  ) => Effect.Effect<QueueEnvironmentMoveResult, EnvironmentMoveError>;
  readonly rewindThread: (
    threadId: ThreadId,
    input: RewindThreadInput,
  ) => Effect.Effect<RewindThreadResult, ThreadServiceError>;
  readonly rewindPreflight: (
    threadId: ThreadId,
    checkpointOrdinal?: number,
  ) => Effect.Effect<RewindPreflight, ThreadServiceError>;
  readonly listQueuedTurns: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<QueuedTurn>, ThreadServiceError>;
  readonly editQueuedTurn: (
    threadId: ThreadId,
    queuedId: string,
    input: EditQueuedTurnInput,
  ) => Effect.Effect<QueuedTurn, ThreadServiceError>;
  readonly cancelQueuedTurn: (
    threadId: ThreadId,
    queuedId: string,
  ) => Effect.Effect<void, ThreadServiceError>;
  readonly promoteQueuedTurn: (
    threadId: ThreadId,
    queuedId: string,
  ) => Effect.Effect<SendTurnResult, ThreadServiceError>;
  readonly steerRun: (
    threadId: ThreadId,
    input: { readonly prompt: string; readonly origin: TurnOrigin },
  ) => Effect.Effect<ThreadTurn, ThreadServiceError>;
  readonly listVisualizations: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<ThreadVisualization>, ThreadServiceError>;
  readonly rename: (threadId: ThreadId, title: string) => Effect.Effect<Thread, ThreadServiceError>;
  readonly update: (
    threadId: ThreadId,
    input: UpdateThreadInput,
  ) => Effect.Effect<Thread, ThreadServiceError>;
  readonly remove: (
    threadId: ThreadId,
    options?: { readonly discardWorktreeChanges: boolean },
  ) => Effect.Effect<void, ThreadServiceError>;
  /** Deletes the threads at once and cleans up their checkpoints and worktrees afterwards. */
  readonly removeInBackground: (threadIds: ReadonlyArray<ThreadId>) => Effect.Effect<void>;
  readonly cleanupsSettled: Effect.Effect<void>;
  readonly respondApproval: (
    threadId: ThreadId,
    approvalId: ApprovalId,
    input: RespondApprovalInput,
  ) => Effect.Effect<void, ThreadServiceError>;
  readonly askUser: (
    threadId: ThreadId,
    input: AskUserInput,
    options?: { readonly signal?: AbortSignal },
  ) => Effect.Effect<AskUserResult, ThreadServiceError>;
  /** Sends a message from the lead's running turn. False when that turn answers in normal text. */
  readonly runs: RunGovernor;
  readonly sendToUser: (threadId: ThreadId, message: string) => Effect.Effect<boolean>;
}
