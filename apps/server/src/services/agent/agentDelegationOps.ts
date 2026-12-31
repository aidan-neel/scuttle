import { makeWorkerStartup, type StartupDeps } from "./workerStartup.ts";
import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentDelegation,
  type AgentIssue,
  type AssignAgentIssueInput,
  type AssignAgentIssueResult,
  type CreateThreadDelegationInput,
  type DelegateAgentTaskInput,
  isMultiSeatRole,
  type PendingApproval,
  type QueuedTurn,
  type Thread,
  type ThreadTurn,
  type TurnStatus,
} from "@scuttle/contracts";
import type { AgentDelegationId, AgentId, AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import type * as GitForgeService from "../GitForgeService.ts";
import type * as GitService from "../GitService.ts";
import type * as ProjectService from "../ProjectService.ts";
import type * as ProviderService from "../ProviderService.ts";
import type * as ThreadService from "../ThreadService.ts";
import { defaultIssueBrief, promptIssueTitle } from "./agentIssuePromptText.ts";
import { isInboundParentThread } from "../environment/remote/inboundParents.ts";
import { takeQuotaFailure } from "../quotaFailures.ts";
import { hasQueuedTurns } from "../threadQueueStore.ts";
import { readThreadById, readTurnsForThread } from "../threadStore.ts";
import type { makeAgentBounceOps } from "./agentBounceOps.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { makeAgentCheckInOp } from "./agentCheckInOps.ts";
import { type DelegationRequest, makeAgentDelegationCore } from "./agentDelegationCore.ts";
import { makeCrewControl } from "./agentCrewControl.ts";
import { makeRestartReconciler } from "./agentRestartReconcile.ts";
import { makeWorkerResume } from "./agentWorkerResume.ts";
import { makeWorkerSettle } from "./agentWorkerSettle.ts";
import type { ChecksWait } from "./checksHold.ts";
import type { CompletionProbe } from "./completionCheck.ts";
import { makeDelegationFollowUpOps } from "./agentDelegationFollowUp.ts";
import { makeDelegationWakeup, type SendTurn } from "./agentDelegationWakeup.ts";
import { issueTurnAttachments } from "./agentIssueAttachments.ts";
import { isStartable, saveAutomaticIssueUpdate } from "./agentIssueTransitions.ts";
import { makeRunWorkers } from "../governance/runWorkers.ts";
import { makeDelegationRequests } from "./agentDelegationRequests.ts";
import { makeAgentPeerOps } from "./agentPeerOps.ts";
import { recordAgentReply } from "./agentReplySummary.ts";
import { makeSeatFanOut } from "./agentSeatOps.ts";
import type { DelegateSeatsInput, DelegationCaller, SeatParent } from "./agentServiceTypes.ts";
import {
  readActiveDelegationByChildThread,
  readDelegationByChildThreadId,
  readDelegationById,
  readIssueById,
  readIssueByIdOnly,
} from "./agentWorkStore.ts";
import { makeWorkerSlots } from "./agentWorkerSlots.ts";
import { AgentServiceError, notFound } from "./errors.ts";
import { inIssueOrder, refuseSecondWorker } from "./issueWorkerGuard.ts";
import { continuesWithQueue, makeWorkerDelivery } from "./workerDelivery.ts";
import { makeWorkerQuotaFallback } from "./workerQuotaFallback.ts";

export const makeAgentDelegationOps = (
  deps: StartupDeps & {
    readonly db: Database;
    readonly cancelRemoteTask: Parameters<typeof makeCrewControl>[0]["cancelRemoteTask"];
    readonly eventBus: EventBus.EventBus["Service"];
    readonly projects: ProjectService.ProjectService["Service"];
    readonly providers: ProviderService.ProviderService["Service"];
    readonly threads: ThreadService.ThreadService["Service"];
    readonly git: GitService.GitService["Service"];
    readonly gitForge: GitForgeService.GitForgeService["Service"];
    readonly requireAgent: (agentId: AgentId) => Effect.Effect<Agent, AgentServiceError>;
    readonly sendAgentTurn: SendTurn<AgentId>;
    readonly sendThreadTurn: SendTurn<ThreadId>;
    readonly bounceOps: Pick<
      ReturnType<typeof makeAgentBounceOps>,
      "handlePrimaryOrParentTurnSettled" | "cancelForDelegation"
    >;
    readonly wakeupDebounceMs?: number;
    readonly workerBlock: () => "cpu" | "memory" | null;
    readonly maxActiveWorkers: () => number | null;
    readonly completionProbe: CompletionProbe;
    readonly checksWait: ChecksWait;
  },
) => {
  const {
    db,
    eventBus,
    projects,
    providers,
    threads,
    git,
    gitForge,
    requireAgent,
    sendAgentTurn,
    sendThreadTurn,
    bounceOps,
    wakeupDebounceMs,
  } = deps;

  const slots = makeWorkerSlots(
    db,
    deps.maxActiveWorkers,
    deps.workerBlock,
    undefined,
    makeRunWorkers(db, deps.maxActiveWorkers),
  );

  const settleWaitingWorker = (
    threadId: ThreadId,
    settling: ReadonlyArray<TurnStatus> = ["completed"],
  ) => {
    const delegation = readActiveDelegationByChildThread(db, threadId);
    if (
      delegation?.status !== "running" ||
      hasRunningTurnOnThread(db, threadId) ||
      continuesWithQueue(db, threadId)
    )
      return;
    const thread = readThreadById(db, threadId);
    const lastTurn = thread
      ? readTurnsForThread(db, thread).findLast((turn) => turn.origin !== "bounce")
      : undefined;
    if (!lastTurn || !settling.includes(lastTurn.status)) return;
    settleWorker(lastTurn, delegation);
  };

  const wakeup = makeDelegationWakeup({
    db,
    sendAgentTurn,
    sendThreadTurn,
    onNoWakeup: (threadId) => settleWaitingWorker(threadId),
    ...(wakeupDebounceMs !== undefined ? { debounceMs: wakeupDebounceMs } : {}),
  });
  // A worker leaving active frees a slot, which a queued worker may be waiting for.
  const leftActive = (parentThreadId: ThreadId) => {
    wakeup.delegationLeftActive(parentThreadId);
    resume.drain();
  };
  const startup = makeWorkerStartup({ ...deps, delegationLeftActive: leftActive });
  const deliver = makeWorkerDelivery({ db, eventBus, threads, slots });
  const peers = makeAgentPeerOps({ db, deliver, waitForWorker: startup.waitForWorker });
  const crew = makeCrewControl({
    cancelStartup: startup.cancel,
    cancelRemoteTask: deps.cancelRemoteTask,
    db,
    eventBus,
    threads,
    bounceOps,
    delegationLeftActive: leftActive,
    silenceWakeup: wakeup.silence,
    noteStoppedWorkers: wakeup.noteStoppedWorkers,
  });
  const settleWorker = makeWorkerSettle({
    db,
    eventBus,
    projects,
    probe: deps.completionProbe,
    checksWait: deps.checksWait,
    scope: deps.scope,
    leftActive,
  });
  const fallBackOnQuota = makeWorkerQuotaFallback({
    db,
    eventBus,
    providers,
    threads,
    scope: deps.scope,
    settleWorker,
  });
  const reconciler = makeRestartReconciler({
    db,
    eventBus,
    threads,
    awaitsWorkers: wakeup.awaitsWorkers,
    settleWorker,
  });
  const resume = makeWorkerResume({
    projects,
    startup,
    worktrees: deps.worktrees,
    db,
    eventBus,
    threads,
    slots,
    delegationLeftActive: leftActive,
  });
  const followUp = makeDelegationFollowUpOps({
    db,
    eventBus,
    deliver,
    waitForWorker: startup.waitForWorker,
    settleWorker,
  });
  const core = makeAgentDelegationCore({
    startup,
    worktrees: deps.worktrees,
    db,
    eventBus,
    providers,
    threads,
    git,
    slots,
    delegationLeftActive: leftActive,
  });
  const fanOutSeats = makeSeatFanOut({ core, providers });

  /** Restarts what a pause held back, once the user's message has started the run again. */
  const continueRun = (threadId: ThreadId) => {
    const workers = threads.runs.takeResumed(threadId);
    if (workers.length === 0) return;
    wakeup.wakeOwedCoordinators(workers);
    resume.drain();
  };

  const handleTurnSettled = (turn: ThreadTurn) => {
    if (turn.status === "running") {
      followUp.reopenForAutomaticTurn(turn);
      continueRun(turn.threadId);
      return;
    }
    const outOfQuota = takeQuotaFailure(db, turn.id, "worker") && turn.status === "failed";
    wakeup.parentTurnSettled(turn);
    const answersWorker = bounceOps.handlePrimaryOrParentTurnSettled(turn);
    const delegation = readActiveDelegationByChildThread(db, turn.threadId);
    if (answersWorker || turn.origin === "bounce") {
      if (turn.userNote !== undefined) recordAgentReply(db, eventBus, turn);
      if (delegation)
        bounceOps.cancelForDelegation(
          delegation.id,
          "The turn that asked ended before its parent answered.",
          { restoreDelegation: true },
        );
      if (!wakeup.awaitsWorkers(turn.threadId))
        settleWaitingWorker(turn.threadId, ["completed", "failed"]);
      return;
    }
    if (!delegation) {
      recordAgentReply(db, eventBus, turn);
      followUp.resettleFollowUpTurn(turn);
      return;
    }
    const steered = turn.status === "interrupted" && hasRunningTurnOnThread(db, turn.threadId);
    const awaiting = turn.status === "completed" && wakeup.awaitsWorkers(turn.threadId);
    const continues = continuesWithQueue(db, turn.threadId);
    bounceOps.cancelForDelegation(
      delegation.id,
      steered
        ? "The worker was steered before its parent answered."
        : "Child thread settled before parent answered.",
      { restoreDelegation: steered || awaiting || continues },
    );
    if (steered || awaiting || continues) return;
    if (outOfQuota) fallBackOnQuota(turn, delegation);
    else settleWorker(turn, delegation);
  };

  /** A worker that kept running for a queued message settles once nothing will start it. */
  const settleWithoutQueue = (threadId: ThreadId) => {
    if (!wakeup.awaitsWorkers(threadId))
      settleWaitingWorker(threadId, ["completed", "interrupted"]);
  };

  const handleThreadUpserted = (thread: Thread) => {
    wakeup.threadStatusChanged(thread);
    if (thread.status.kind === "error" && hasQueuedTurns(db, thread.id))
      settleWithoutQueue(thread.id);
  };

  const handleQueueUpdated = (threadId: ThreadId, queued: ReadonlyArray<QueuedTurn>) => {
    wakeup.queueChanged(threadId, queued);
    if (queued.length === 0) settleWithoutQueue(threadId);
  };

  const handleThreadDeleted = (threadId: ThreadId, parentThreadId?: ThreadId) => {
    wakeup.silence(threadId);
    if (parentThreadId !== undefined) leftActive(parentThreadId);
  };

  const { agentRequest, threadRequest } = makeDelegationRequests({
    db,
    eventBus,
    projects,
    git,
    requireAgent,
  });

  const startWorker = Effect.fn("AgentService.startWorker")(function* (request: DelegationRequest) {
    if (
      isMultiSeatRole(request.role) &&
      !request.modelSelection &&
      !request.providerId &&
      !request.model
    )
      return yield* new AgentServiceError({
        reason: "invalid",
        detail: `Role "${request.role}" starts one worker per seat, which only the scuttle_delegate_task MCP tool does. Use that tool, or name a model to start a single worker.`,
      });
    const issue = request.issueId && request.agent ? readIssueByIdOnly(db, request.issueId) : null;
    yield* refuseSecondWorker(db, issue, request);
    return yield* core.delegate(request);
  });

  const delegateTask = Effect.fn("AgentService.delegateTask")(function* (
    agentId: AgentId,
    input: DelegateAgentTaskInput,
    caller?: DelegationCaller,
  ) {
    const start = agentRequest(agentId, input, caller).pipe(Effect.flatMap(startWorker));
    return yield* inIssueOrder(db, input, start);
  });

  const delegateFromThread = Effect.fn("AgentService.delegateFromThread")(function* (
    parentThreadId: ThreadId,
    input: CreateThreadDelegationInput,
    caller?: DelegationCaller,
  ) {
    const start = threadRequest(parentThreadId, input, caller).pipe(Effect.flatMap(startWorker));
    return yield* inIssueOrder(db, input, start);
  });

  const delegateSeats = Effect.fn("AgentService.delegateSeats")(function* (
    parent: SeatParent,
    input: DelegateSeatsInput,
    caller?: DelegationCaller,
  ) {
    const { seats, ...task } = input;
    const request =
      parent.kind === "agent"
        ? yield* agentRequest(parent.agentId, task, caller)
        : yield* threadRequest(parent.threadId, task, caller);
    return yield* fanOutSeats({ ...request, role: input.role }, seats);
  });

  const cancelDelegation = Effect.fn("AgentService.cancelDelegation")(function* (
    agentId: AgentId,
    delegationId: AgentDelegationId,
  ) {
    yield* requireAgent(agentId);
    const existing = readDelegationById(db, agentId, delegationId);
    if (!existing) return yield* notFound("Delegation", delegationId);
    return yield* crew.cancelExisting(existing);
  });

  const assignIssueToAgent = Effect.fn("AgentService.assignIssueToAgent")(function* (
    agent: Agent,
    issue: AgentIssue,
    input: AssignAgentIssueInput | undefined,
  ) {
    const runner = input?.agentId ? yield* requireAgent(input.agentId) : agent;
    if (runner.projectId !== agent.projectId) {
      return yield* new AgentServiceError({
        reason: "invalid",
        detail: `${runner.name} is in a different project than issue ${issue.key}. Pick an agent from the same project.`,
      });
    }

    const updatedIssue: AgentIssue = {
      ...issue,
      assignedThreadId: runner.primaryThreadId,
      assignee: { kind: "agent", agentId: runner.id },
      state: isStartable(issue.state) ? "in_progress" : issue.state,
      updatedAt: new Date().toISOString(),
    };
    saveAutomaticIssueUpdate(
      db,
      eventBus,
      issue,
      updatedIssue,
      `when ${runner.name} took ownership`,
    );

    const prompt = [
      `Resolve this issue: ${issue.key}`,
      ...(input?.brief ? ["", `Guidance: ${input.brief}`] : []),
    ].join("\n");
    const turn = yield* sendAgentTurn(runner.id, {
      prompt,
      ...issueTurnAttachments(issue),
      ...(input?.modelSelection ? { modelSelection: input.modelSelection } : {}),
    });
    return { mode: "agent", issue: updatedIssue, turn } satisfies AssignAgentIssueResult;
  });

  const assignIssueAsPr = Effect.fn("AgentService.assignIssueAsPr")(function* (
    agent: Agent,
    issue: AgentIssue,
    input: AssignAgentIssueInput | undefined,
  ) {
    const isGithubIssue = issue.github !== undefined;
    const delegation = yield* delegateTask(agent.id, {
      role: input?.role ?? "workhorse",
      kind: "pr",
      title: `${issue.key}: ${isGithubIssue ? promptIssueTitle(issue, 200) : issue.title}`,
      brief: input?.brief?.trim() || defaultIssueBrief(issue),
      runtime: input?.runtime ?? "worktree",
      issueId: issue.id,
      ...(input?.allowSecondWorker ? { allowSecondWorker: true } : {}),
      ...(input?.modelSelection ? { modelSelection: input.modelSelection } : {}),
    });
    return {
      mode: "pr",
      issue: readIssueById(db, agent.id, issue.id) ?? issue,
      delegation,
    } satisfies AssignAgentIssueResult;
  });

  const assignIssue = Effect.fn("AgentService.assignIssue")(function* (
    agentId: AgentId,
    issueId: AgentIssueId,
    input?: AssignAgentIssueInput,
  ) {
    const agent = yield* requireAgent(agentId);
    const issue = readIssueById(db, agent.id, issueId);
    if (!issue) return yield* notFound("Issue", issueId);
    return (input?.mode ?? "pr") === "agent"
      ? yield* assignIssueToAgent(agent, issue, input)
      : yield* assignIssueAsPr(agent, issue, input);
  });

  const runCheckIn = makeAgentCheckInOp({
    db,
    eventBus,
    git,
    gitForge,
    requireAgent,
    sendAgentTurn,
  });

  const approvalRequested = (delegation: AgentDelegation, approval: PendingApproval) => {
    if (approval.kind !== "permission") return;
    const child = readThreadById(db, delegation.childThreadId);
    const parent = readThreadById(db, delegation.parentThreadId);
    if (!child || !parent || child.runtimeMode !== "auto") return;
    if (parent.runtimeMode !== "auto" && parent.runtimeMode !== "full-access") return;
    // A lead on another machine hears about it there.
    if (isInboundParentThread(db, parent.id)) return;
    wakeup.notifyApproval(delegation, approval);
  };

  const handleApprovalUpdated = (approval: PendingApproval) => {
    if (approval.kind !== "permission") return;
    if (approval.status === "resolved") {
      const delegation = readDelegationByChildThreadId(db, approval.threadId);
      if (delegation) wakeup.clearApproval(delegation.parentThreadId);
      return;
    }
    if (approval.status !== "pending") return;
    const delegation = readActiveDelegationByChildThread(db, approval.threadId);
    if (delegation) approvalRequested(delegation, approval);
  };

  return {
    delegationLeftActive: leftActive,
    handleTurnSettled,
    handleThreadDeleted,
    handleThreadUpserted,
    handleQueueUpdated,
    handleApprovalUpdated,
    approvalRequested,
    approvalsClosed: wakeup.clearApproval,
    reconcileRecoveredDelegations: reconciler.reconcileAtStartup,
    settleRecoveredWorkers: reconciler.settlePendingAfterRestart,
    wakeOwedCoordinators: () => wakeup.wakeOwedCoordinators(),
    resumeQueuedWorkers: resume.drain,
    monitorQueue: resume.monitor,
    delegateTask,
    delegateFromThread,
    delegateSeats,
    assignIssue,
    cancelDelegation,
    cancelDelegationById: crew.cancelById,
    stopThread: crew.stopThread,
    stopWorkers: crew.stopWorkers,
    steerDelegation: crew.steerDelegation,
    listCrewApprovals: (threadId: ThreadId) => Effect.sync(() => crew.listCrewApprovals(threadId)),
    messageDelegation: followUp.messageDelegation,
    messagePeer: peers.messagePeer,
    runCheckIn,
    dispose: wakeup.dispose,
  };
};
