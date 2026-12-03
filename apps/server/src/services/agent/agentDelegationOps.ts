import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentIssue,
  type AssignAgentIssueInput,
  type AssignAgentIssueResult,
  type CreateThreadDelegationInput,
  type DelegateAgentTaskInput,
  isMultiSeatRole,
  type Project,
  type ThreadTurn,
  type TurnStatus,
} from "@scuttle/contracts";
import type { AgentDelegationId, AgentId, AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { CrewLimits } from "../../serverLimits.ts";
import type * as EventBus from "../EventBus.ts";
import type * as GitForgeService from "../GitForgeService.ts";
import type * as GitService from "../GitService.ts";
import type * as ProjectService from "../ProjectService.ts";
import type * as ProviderService from "../ProviderService.ts";
import type * as ThreadService from "../ThreadService.ts";
import { promptIssueDescription, promptIssueTitle } from "./agentIssuePromptText.ts";
import { refreshLocalThreadBranch } from "../threadLocationUpdate.ts";
import { readThreadById, readTurnsForThread } from "../threadStore.ts";
import type { makeAgentBounceOps } from "./agentBounceOps.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { makeAgentCheckInOp } from "./agentCheckInOps.ts";
import { type DelegationRequest, makeAgentDelegationCore } from "./agentDelegationCore.ts";
import { exhaustedCrewBudget } from "./agentBudget.ts";
import { makeCrewControl } from "./agentCrewControl.ts";
import { makeWorkerResume } from "./agentWorkerResume.ts";
import { makeWorkerSettle } from "./agentWorkerSettle.ts";
import type { CompletionProbe } from "./completionCheck.ts";
import { makeDelegationFollowUpOps } from "./agentDelegationFollowUp.ts";
import { makeDelegationWakeup, type SendTurn } from "./agentDelegationWakeup.ts";
import { describeIssueAttachments, issueTurnAttachments } from "./agentIssueAttachments.ts";
import { saveAutomaticIssueUpdate } from "./agentIssueTransitions.ts";
import { makeAgentPeerOps } from "./agentPeerOps.ts";
import { recordAgentReply } from "./agentReplySummary.ts";
import { makeSeatFanOut } from "./agentSeatOps.ts";
import type { DelegateSeatsInput, DelegationCaller, SeatParent } from "./agentServiceTypes.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import {
  listActiveDelegations,
  readActiveDelegationByChildThread,
  readDelegationByChildThreadId,
  readDelegationById,
  readIssueById,
} from "./agentWorkStore.ts";
import { makeWorkerSlots } from "./agentWorkerSlots.ts";
import { AgentServiceError, notFound } from "./errors.ts";
import { isReviewRequest, reviewRoundLimitReached } from "./reviewRounds.ts";

const defaultIssueBrief = (issue: AgentIssue): string =>
  issue.github === undefined
    ? issue.description || issue.title
    : [
        `Resolve GitHub issue ${issue.key}: ${promptIssueTitle(issue, 200)}`,
        ...promptIssueDescription(issue),
      ].join("\n");

export const makeAgentDelegationOps = (deps: {
  readonly db: Database;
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
  readonly maxActiveWorkers: number | null;
  readonly crewLimits: CrewLimits;
  readonly completionProbe: CompletionProbe;
}) => {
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

  const slots = makeWorkerSlots(db, deps.maxActiveWorkers);
  const peers = makeAgentPeerOps({ db, eventBus, threads, slots });

  const settleWaitingWorker = (
    threadId: ThreadId,
    settling: ReadonlyArray<TurnStatus> = ["completed"],
  ) => {
    const delegation = readActiveDelegationByChildThread(db, threadId);
    if (delegation?.status !== "running" || hasRunningTurnOnThread(db, threadId)) return;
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
  const crew = makeCrewControl({
    db,
    eventBus,
    threads,
    bounceOps,
    limits: deps.crewLimits,
    delegationLeftActive: leftActive,
    silenceWakeup: wakeup.silence,
    noteStoppedWorkers: wakeup.noteStoppedWorkers,
  });
  const settleWorker = makeWorkerSettle({
    db,
    eventBus,
    projects,
    probe: deps.completionProbe,
    leftActive,
  });
  const resume = makeWorkerResume({
    db,
    eventBus,
    threads,
    slots,
    admitRun: crew.admitRun,
    delegationLeftActive: leftActive,
  });
  const followUp = makeDelegationFollowUpOps({
    db,
    eventBus,
    threads,
    slots,
    admitRun: crew.admitRun,
    settleWorker,
  });
  const core = makeAgentDelegationCore({
    db,
    eventBus,
    providers,
    threads,
    git,
    slots,
    limits: deps.crewLimits,
    delegationLeftActive: leftActive,
  });
  const fanOutSeats = makeSeatFanOut({ core, providers });

  const handleTurnSettled = (turn: ThreadTurn) => {
    if (turn.status === "running") {
      followUp.reopenForAutomaticTurn(turn);
      return;
    }
    wakeup.parentTurnSettled(turn);
    const answersWorker = bounceOps.handlePrimaryOrParentTurnSettled(turn);
    const delegation = readActiveDelegationByChildThread(db, turn.threadId);
    if (answersWorker || turn.origin === "bounce") {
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
    bounceOps.cancelForDelegation(
      delegation.id,
      steered
        ? "The worker was steered before its parent answered."
        : "Child thread settled before parent answered.",
      { restoreDelegation: steered || awaiting },
    );
    if (steered || awaiting) return;
    settleWorker(turn, delegation);
  };

  // The deleted thread's delegation is gone with it, so any worker may have waited on it.
  const handleThreadDeleted = () => {
    for (const d of listActiveDelegations(db)) leftActive(d.childThreadId);
  };

  const getProject = (projectId: Project["id"]) =>
    projects
      .get(projectId)
      .pipe(
        Effect.mapError(
          (err) => new AgentServiceError({ reason: "not-found", detail: err.message }),
        ),
      );

  const workerThreadOf = (agentId: AgentId, threadId: ThreadId | undefined) =>
    threadId !== undefined && readDelegationByChildThreadId(db, threadId)?.agentId === agentId
      ? readThreadById(db, threadId)
      : null;

  const agentRequest = Effect.fn("AgentService.agentDelegationRequest")(function* (
    agentId: AgentId,
    input: DelegateAgentTaskInput,
    caller?: DelegationCaller,
  ) {
    const agent = yield* requireAgent(agentId);
    const project = yield* getProject(agent.projectId);
    const worker = workerThreadOf(agentId, caller?.callerThreadId);
    if (!worker)
      yield* refreshLocalThreadBranch({ db, eventBus, git, projects }, agent.primaryThreadId).pipe(
        Effect.mapError(
          (err) => new AgentServiceError({ reason: "not-found", detail: err.message }),
        ),
      );

    return {
      ...input,
      ...caller,
      ...(worker
        ? { fallbackSelection: worker.modelSelection, branch: input.branch ?? worker.branch }
        : {}),
      parentThreadId: worker?.id ?? agent.primaryThreadId,
      project,
      agent,
    } satisfies DelegationRequest & Partial<DelegationCaller>;
  });

  const threadRequest = Effect.fn("AgentService.threadDelegationRequest")(function* (
    parentThreadId: ThreadId,
    input: CreateThreadDelegationInput,
    caller?: DelegationCaller,
  ) {
    const parentThread = readThreadById(db, parentThreadId);
    if (!parentThread) return yield* notFound("Thread", parentThreadId);
    const project = yield* getProject(parentThread.projectId);
    return {
      ...input,
      ...caller,
      parentThreadId: parentThread.id,
      project,
      agent: readAgentByPrimaryThreadId(db, parentThread.id),
      fallbackSelection: parentThread.modelSelection,
      role: input.role ?? "workhorse",
      kind: input.kind ?? "task",
      branch: input.branch ?? parentThread.branch,
    } satisfies DelegationRequest & Partial<DelegationCaller>;
  });

  const admitRequest = (request: Pick<DelegationRequest, "parentThreadId" | "kind" | "role">) => {
    const overBudget = exhaustedCrewBudget(db, request.parentThreadId, deps.crewLimits);
    const tooManyReviews = isReviewRequest(request)
      ? reviewRoundLimitReached(db, request.parentThreadId, deps.crewLimits.maxReviewRounds)
      : null;
    if (overBudget !== null)
      return Effect.fail(
        new AgentServiceError({
          reason: "rejected",
          detail: `No new worker started: ${overBudget}.`,
        }),
      );
    return tooManyReviews === null
      ? Effect.void
      : Effect.fail(new AgentServiceError({ reason: "rejected", detail: tooManyReviews }));
  };

  const delegateOne = Effect.fn("AgentService.delegateOne")(function* (request: DelegationRequest) {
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
    yield* admitRequest(request);
    return yield* core.delegate(request);
  });

  const delegateTask = Effect.fn("AgentService.delegateTask")(function* (
    agentId: AgentId,
    input: DelegateAgentTaskInput,
    caller?: DelegationCaller,
  ) {
    return yield* delegateOne(yield* agentRequest(agentId, input, caller));
  });

  const delegateFromThread = Effect.fn("AgentService.delegateFromThread")(function* (
    parentThreadId: ThreadId,
    input: CreateThreadDelegationInput,
    caller?: DelegationCaller,
  ) {
    return yield* delegateOne(yield* threadRequest(parentThreadId, input, caller));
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
    yield* admitRequest({ ...request, role: input.role });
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
      state: issue.state === "backlog" || issue.state === "todo" ? "in_progress" : issue.state,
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
      `Take ownership of issue **${issue.key}: ${promptIssueTitle(issue, 200)}** (${issue.id}).`,
      ...(issue.description ? ["", ...promptIssueDescription(issue)] : []),
      ...describeIssueAttachments(db, issue),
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

  return {
    handleTurnSettled,
    handleThreadDeleted,
    handleThreadUpserted: wakeup.threadStatusChanged,
    handleQueueUpdated: wakeup.queueChanged,
    wakeOwedCoordinators: wakeup.wakeOwedCoordinators,
    resumeQueuedWorkers: resume.drain,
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
    handleActivity: crew.handleActivity,
    messageDelegation: followUp.messageDelegation,
    messagePeer: peers.messagePeer,
    runCheckIn,
    dispose: wakeup.dispose,
  };
};
