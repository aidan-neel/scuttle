import type { PromotionCaller } from "./agentPromoteOps.ts";
import type {
  Agent,
  AgentCheckIn,
  AgentDelegation,
  AgentDelegationQuestion,
  AgentDetail,
  AgentTokenReport,
  AgentIssue,
  AgentIssueActivity,
  AgentMemory,
  AgentScratchpad,
  AskDelegationParentInput,
  AssignAgentIssueInput,
  AssignAgentIssueResult,
  CreateAgentInput,
  CreateIssueCommentInput,
  CreateIssueInput,
  CreateMemoryInput,
  CreateThreadDelegationInput,
  DelegateAgentTaskInput,
  CrewApproval,
  DelegationLink,
  MoveAgentEnvironmentResult,
  MoveEnvironmentInput,
  PromoteThreadToAgentInput,
  PromoteThreadToAgentResult,
  ModelFallback,
  MultiSeatRole,
  ProviderKind,
  RuntimeMode,
  SendTurnInput,
  SendTurnResult,
  SetupAgentStartInput,
  ThreadTurn,
  TriggerCheckInInput,
  TurnOrigin,
  UpdateAgentInput,
  UpdateIssueInput,
  UpdateMemoryInput,
  WriteScratchpadInput,
} from "@scuttle/contracts";
import type { WorkerDelivery } from "./workerDelivery.ts";
import type {
  AgentDelegationId,
  AgentId,
  AgentIssueId,
  AgentMemoryId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import type { EnvironmentMoveError } from "../environment/threadEnvironmentMove.ts";
import type * as Effect from "effect/Effect";
import type { IssueAttachmentFile } from "./agentIssueAttachments.ts";
import type { PeerMessageDelivery } from "./agentPeerOps.ts";
import type { Seat, SeatDelegations } from "./agentSeatOps.ts";
import type { CrewFindingView } from "./crewFindings.ts";
import type { AgentServiceError } from "./errors.ts";

export interface DelegationCaller {
  readonly backgroundWorktree?: boolean;
  readonly callerProviderKind: ProviderKind | null;
  /** The thread that delegates. A worker's own workers report to it instead of to the agent. */
  readonly callerThreadId?: ThreadId;
  /** The seat the caller picked the model from, for when that model runs out of quota. */
  readonly modelFallback?: ModelFallback | undefined;
}

export type SeatParent =
  | { readonly kind: "agent"; readonly agentId: AgentId }
  | { readonly kind: "thread"; readonly threadId: ThreadId };

export interface DelegateSeatsInput extends Omit<
  DelegateAgentTaskInput,
  "role" | "modelSelection"
> {
  readonly role: MultiSeatRole;
  readonly seats: ReadonlyArray<Seat>;
}

export interface CreateAgentOptions {
  readonly runtimeMode?: RuntimeMode | undefined;
  /** Runs in the transaction that saves the agent, so both are kept or neither is. */
  readonly onInsert?: ((agent: Agent) => void) | undefined;
}

interface AgentServiceShape {
  readonly list: () => Effect.Effect<ReadonlyArray<Agent>>;
  readonly getTokens: (agentId: AgentId) => Effect.Effect<AgentTokenReport, AgentServiceError>;
  readonly getDetail: (agentId: AgentId) => Effect.Effect<AgentDetail, AgentServiceError>;
  readonly create: (
    input: CreateAgentInput,
    options?: CreateAgentOptions,
  ) => Effect.Effect<Agent, AgentServiceError>;
  readonly moveEnvironment: (
    agentId: AgentId,
    input: MoveEnvironmentInput,
  ) => Effect.Effect<MoveAgentEnvironmentResult, EnvironmentMoveError>;
  readonly update: (
    agentId: AgentId,
    input: UpdateAgentInput,
  ) => Effect.Effect<Agent, AgentServiceError>;
  /** Pass "keep" to delete the issue images yourself, in one pass. */
  readonly remove: (agentId: AgentId, images?: "keep") => Effect.Effect<void, AgentServiceError>;
  readonly promoteThread: (
    threadId: ThreadId,
    input: PromoteThreadToAgentInput,
    caller?: PromotionCaller,
  ) => Effect.Effect<PromoteThreadToAgentResult, AgentServiceError>;
  /** Starts a turn on the bot's main thread, steering a busy one. For callers that need a turn back. */
  readonly sendTurn: (
    agentId: AgentId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) => Effect.Effect<ThreadTurn, AgentServiceError>;
  /** Sends a person's message as the composer does: queued behind a running turn unless it steers. */
  readonly dispatchTurn: (
    agentId: AgentId,
    input: SendTurnInput,
  ) => Effect.Effect<SendTurnResult, AgentServiceError>;
  readonly startSetup: (
    agentId: AgentId,
    input?: SetupAgentStartInput,
  ) => Effect.Effect<ThreadTurn, AgentServiceError>;
  readonly listMemories: (
    agentId: AgentId,
    query?: string,
  ) => Effect.Effect<ReadonlyArray<AgentMemory>, AgentServiceError>;
  readonly searchMemories: (
    agentId: AgentId,
    query: string,
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<AgentMemory>, AgentServiceError>;
  readonly createMemory: (
    agentId: AgentId,
    input: CreateMemoryInput,
  ) => Effect.Effect<AgentMemory, AgentServiceError>;
  readonly updateMemory: (
    agentId: AgentId,
    memoryId: AgentMemoryId,
    input: UpdateMemoryInput,
  ) => Effect.Effect<AgentMemory, AgentServiceError>;
  readonly deleteMemory: (
    agentId: AgentId,
    memoryId: AgentMemoryId,
  ) => Effect.Effect<void, AgentServiceError>;
  readonly readScratchpad: (agentId: AgentId) => Effect.Effect<AgentScratchpad, AgentServiceError>;
  readonly writeScratchpad: (
    agentId: AgentId,
    input: WriteScratchpadInput,
    writtenFromThreadId?: ThreadId,
  ) => Effect.Effect<AgentScratchpad, AgentServiceError>;
  readonly listAllIssues: () => Effect.Effect<ReadonlyArray<AgentIssue>>;
  readonly listIssueAttachmentFiles: (
    agentId: AgentId,
    issueId: AgentIssueId,
  ) => Effect.Effect<ReadonlyArray<IssueAttachmentFile>, AgentServiceError>;
  readonly listIssues: (
    agentId: AgentId,
  ) => Effect.Effect<ReadonlyArray<AgentIssue>, AgentServiceError>;
  readonly listIssueActivities: (
    agentId: AgentId,
    issueId: AgentIssueId,
  ) => Effect.Effect<ReadonlyArray<AgentIssueActivity>, AgentServiceError>;
  readonly createIssue: (
    agentId: AgentId,
    input: CreateIssueInput,
  ) => Effect.Effect<AgentIssue, AgentServiceError>;
  readonly updateIssue: (
    agentId: AgentId,
    issueId: AgentIssueId,
    input: UpdateIssueInput,
  ) => Effect.Effect<AgentIssue, AgentServiceError>;
  readonly addIssueComment: (
    agentId: AgentId,
    issueId: AgentIssueId,
    input: CreateIssueCommentInput,
  ) => Effect.Effect<AgentIssueActivity, AgentServiceError>;
  readonly deleteIssue: (
    agentId: AgentId,
    issueId: AgentIssueId,
  ) => Effect.Effect<void, AgentServiceError>;
  readonly syncIssues: (
    agentId: AgentId,
  ) => Effect.Effect<ReadonlyArray<AgentIssue>, AgentServiceError>;
  readonly assignIssue: (
    agentId: AgentId,
    issueId: AgentIssueId,
    input?: AssignAgentIssueInput,
  ) => Effect.Effect<AssignAgentIssueResult, AgentServiceError>;
  readonly listDelegations: (
    agentId: AgentId,
  ) => Effect.Effect<ReadonlyArray<AgentDelegation>, AgentServiceError>;
  readonly delegateTask: (
    agentId: AgentId,
    input: DelegateAgentTaskInput,
    caller?: DelegationCaller,
  ) => Effect.Effect<AgentDelegation, AgentServiceError>;
  readonly cancelDelegation: (
    agentId: AgentId,
    delegationId: AgentDelegationId,
  ) => Effect.Effect<AgentDelegation, AgentServiceError>;
  readonly askParent: (
    agentId: AgentId,
    delegationId: AgentDelegationId,
    input: AskDelegationParentInput,
    options?: { readonly signal?: AbortSignal },
  ) => Effect.Effect<AgentDelegationQuestion, AgentServiceError>;
  readonly answerDelegationQuestion: (
    delegationId: AgentDelegationId,
    parentThreadId: ThreadId,
    answer: string,
  ) => Effect.Effect<AgentDelegationQuestion, AgentServiceError>;
  readonly listDelegationQuestions: (
    agentId: AgentId,
    delegationId: AgentDelegationId,
  ) => Effect.Effect<ReadonlyArray<AgentDelegationQuestion>, AgentServiceError>;
  readonly runCheckIn: (
    agentId: AgentId,
    input?: TriggerCheckInInput,
  ) => Effect.Effect<AgentCheckIn, AgentServiceError>;
}

export interface UnifiedAgentServiceShape extends AgentServiceShape {
  readonly listActiveDelegationLinks: () => Effect.Effect<ReadonlyArray<DelegationLink>>;
  readonly listThreadDelegations: (
    parentThreadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<AgentDelegation>, AgentServiceError>;
  readonly delegateFromThread: (
    parentThreadId: ThreadId,
    input: CreateThreadDelegationInput,
    caller?: DelegationCaller,
  ) => Effect.Effect<AgentDelegation, AgentServiceError>;
  readonly delegateSeats: (
    parent: SeatParent,
    input: DelegateSeatsInput,
    caller?: DelegationCaller,
  ) => Effect.Effect<SeatDelegations, AgentServiceError>;
  readonly getDelegation: (
    delegationId: AgentDelegationId,
  ) => Effect.Effect<AgentDelegation, AgentServiceError>;
  readonly cancelDelegationById: (
    delegationId: AgentDelegationId,
    reason?: string,
  ) => Effect.Effect<AgentDelegation, AgentServiceError>;
  readonly stopThread: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<AgentDelegation>, AgentServiceError>;
  readonly stopWorkers: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<AgentDelegation>, AgentServiceError>;
  readonly steerDelegation: (
    delegationId: AgentDelegationId,
    message: string,
  ) => Effect.Effect<
    {
      readonly delegation: AgentDelegation;
      readonly turnId: TurnId;
    },
    AgentServiceError
  >;
  readonly listCrewApprovals: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<CrewApproval>>;
  readonly resumeAfterRestart: () => Effect.Effect<void>;
  readonly messagePeer: (
    callerThreadId: ThreadId,
    target: string,
    message: string,
    callerProviderKind?: ProviderKind,
  ) => Effect.Effect<PeerMessageDelivery, AgentServiceError>;
  /** Shares a finding with the caller's crew when `share` has text, and lists the newest ones. */
  readonly crewFindings: (
    callerThreadId: ThreadId,
    share: string,
    callerProviderKind?: ProviderKind,
  ) => Effect.Effect<ReadonlyArray<CrewFindingView>, AgentServiceError>;
  readonly messageDelegation: (
    delegationId: AgentDelegationId,
    message: string,
  ) => Effect.Effect<WorkerDelivery, AgentServiceError>;
  readonly askParentByDelegation: (
    delegationId: AgentDelegationId,
    input: AskDelegationParentInput,
    options?: { readonly signal?: AbortSignal },
  ) => Effect.Effect<AgentDelegationQuestion, AgentServiceError>;
  readonly listDelegationQuestionsById: (
    delegationId: AgentDelegationId,
  ) => Effect.Effect<ReadonlyArray<AgentDelegationQuestion>, AgentServiceError>;
}
