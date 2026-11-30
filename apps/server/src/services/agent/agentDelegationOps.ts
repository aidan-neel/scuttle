import type { Database } from "bun:sqlite";
import type {
  Agent,
  AgentDelegation,
  AgentDelegationKind,
  AgentIssue,
  AgentModelRole,
  AssignAgentIssueInput,
  AssignAgentIssueResult,
  CreateThreadDelegationInput,
  DelegateAgentTaskInput,
  ModelSelection,
  Project,
  ProviderKind,
  ThreadTurn,
} from "@scuttle/contracts";
import {
  AgentDelegationId,
  type AgentId,
  type AgentIssueId,
  type ThreadId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import type * as GitForgeService from "../GitForgeService.ts";
import type * as GitService from "../GitService.ts";
import type * as ProjectService from "../ProjectService.ts";
import type * as ProviderService from "../ProviderService.ts";
import type * as ThreadService from "../ThreadService.ts";
import { readThreadById, renameThreadRow } from "../threadStore.ts";
import {
  buildThreadDelegationBrief,
  resolveDelegationModelSelection,
  settleChildDelegationOutcome,
} from "./agentBounceDispatcher.ts";
import type { makeAgentBounceOps } from "./agentBounceOps.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { makeAgentCheckInOp } from "./agentCheckInOps.ts";
import { makeDelegationFollowUpOps } from "./agentDelegationFollowUp.ts";
import { makeDelegationPolicy } from "./agentDelegationPolicy.ts";
import { makeDelegationWakeup, type SendTurn } from "./agentDelegationWakeup.ts";
import { describeIssueAttachments, issueTurnAttachments } from "./agentIssueAttachments.ts";
import { buildDelegationBrief } from "./agentPrompts.ts";
import { listMemories, readAgentById, readAgentByPrimaryThreadId } from "./agentStore.ts";
import {
  formatDelegationLink,
  insertDelegation,
  issueKeyPrefix,
  nextWorkKey,
  readActiveDelegationByChildThread,
  readDelegationByDelegationId,
  readDelegationById,
  readIssueById,
  updateDelegationRow,
} from "./agentWorkStore.ts";
import { saveAutomaticIssueUpdate } from "./agentIssueTransitions.ts";
import { supportedRuntime } from "./agentRuntime.ts";
import type { DelegationCaller } from "./agentServiceTypes.ts";
import { AgentServiceError } from "./errors.ts";
import { recordAgentReply } from "./agentReplySummary.ts";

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

  const followUp = makeDelegationFollowUpOps({ db, eventBus, threads });
  const wakeup = makeDelegationWakeup({
    db,
    sendAgentTurn,
    sendThreadTurn,
    ...(wakeupDebounceMs !== undefined ? { debounceMs: wakeupDebounceMs } : {}),
  });

  const handleTurnSettled = (turn: ThreadTurn) => {
    if (turn.status === "running") return;
    wakeup.parentTurnSettled(turn);
    if (bounceOps.handlePrimaryOrParentTurnSettled(turn)) return;
    const delegation = readActiveDelegationByChildThread(db, turn.threadId);
    if (!delegation) {
      recordAgentReply(db, eventBus, turn);
      const resettled = followUp.resettleFollowUpTurn(turn);
      if (resettled) wakeup.delegationLeftActive(resettled.parentThreadId);
      return;
    }
    const steered = turn.status === "interrupted" && hasRunningTurnOnThread(db, turn.threadId);
    bounceOps.cancelForDelegation(
      delegation.id,
      steered
        ? "The worker was steered before its parent answered."
        : "Child thread settled before parent answered.",
      { restoreDelegation: steered },
    );
    if (steered) return;
    settleChildDelegationOutcome(db, eventBus, turn, delegation);
    wakeup.delegationLeftActive(delegation.parentThreadId);
  };

  const delegateCore = Effect.fn("AgentService.delegateCore")(function* (input: {
    readonly parentThreadId: ThreadId;
    readonly project: Project;
    readonly agent: Agent | null;
    readonly fallbackSelection?: ModelSelection;
    readonly role: AgentModelRole;
    readonly kind: AgentDelegationKind;
    readonly title: string;
    readonly brief: string;
    readonly runtime?: CreateThreadDelegationInput["runtime"];
    readonly branch?: string;
    readonly headBranch?: string;
    readonly issueId?: AgentIssueId;
    readonly modelSelection?: ModelSelection;
    readonly providerId?: CreateThreadDelegationInput["providerId"];
    readonly model?: string;
    readonly effort?: CreateThreadDelegationInput["effort"];
    readonly helperModels?: ModelSelection["helperModels"];
    readonly maxBounces?: number;
    readonly callerProviderKind?: ProviderKind | null;
  }) {
    let linkedIssue: AgentIssue | null = null;
    if (input.issueId && input.agent) {
      linkedIssue = readIssueById(db, input.agent.id, input.issueId);
      if (!linkedIssue)
        return yield* new AgentServiceError({
          reason: "not-found",
          detail: `Issue "${input.issueId}" was not found.`,
        });
    }
    const policy = makeDelegationPolicy(db, input);
    const snapshots = input.modelSelection ? [] : policy.rank(yield* providers.listSnapshots());
    const resolved = resolveDelegationModelSelection({
      db,
      snapshots,
      fallback: policy.fallback(snapshots),
      projectId: input.project.id,
      agent: input.agent,
      role: input.role,
      ...(input.modelSelection ? { explicitSelection: input.modelSelection } : {}),
      ...(input.providerId ? { providerId: input.providerId } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.effort ? { effort: input.effort } : {}),
    });
    if ("missingProviderId" in resolved) {
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Provider "${resolved.missingProviderId}" was not found.`,
      });
    }
    const agyBlocked = policy.check(resolved);
    if (agyBlocked !== null)
      return yield* new AgentServiceError({ reason: "rejected", detail: agyBlocked });
    const runtime = yield* supportedRuntime(git, input.project.path, input.runtime ?? "worktree");
    if (input.headBranch && runtime !== "worktree")
      return yield* new AgentServiceError({
        reason: "invalid",
        detail: "headBranch needs the worktree runtime in a Git repository with a commit.",
      });
    const selection: ModelSelection = input.helperModels
      ? { ...resolved, helperModels: input.helperModels }
      : resolved;
    const maxBounces = input.maxBounces ?? 3;
    const delegationId = AgentDelegationId.make(crypto.randomUUID());
    const childThread = yield* threads
      .createIdle({
        projectId: input.project.id,
        title: input.title,
        runtime,
        branch: input.branch?.trim() || input.project.defaultBranch,
        modelSelection: resolved,
        setupWorktree: runtime === "worktree",
        headBranch: input.headBranch,
      })
      .pipe(
        Effect.mapError(
          (err) => new AgentServiceError({ reason: "rejected", detail: err.message }),
        ),
      );

    const key = nextWorkKey(db, input.project.threadCode ?? issueKeyPrefix(input.project.name));
    const fullBrief = input.agent
      ? buildDelegationBrief({
          agent: input.agent,
          delegationId,
          maxBounces,
          kind: input.kind,
          title: input.title,
          brief: input.brief,
          pinnedMemories: listMemories(db, input.agent.id, 30).filter((m) => m.pinned),
          issue: linkedIssue,
          issueImages: linkedIssue ? describeIssueAttachments(db, linkedIssue) : [],
          isWorktree: runtime === "worktree",
        })
      : buildThreadDelegationBrief({
          project: input.project,
          delegationId,
          maxBounces,
          kind: input.kind,
          title: input.title,
          brief: input.brief,
          isWorktree: runtime === "worktree",
        });

    const now = new Date().toISOString();
    const delegation: AgentDelegation = {
      id: delegationId,
      ...(input.agent ? { agentId: input.agent.id } : {}),
      parentThreadId: input.parentThreadId,
      childThreadId: childThread.id,
      key,
      link: formatDelegationLink({ key, title: input.title, childThreadId: childThread.id }),
      role: input.role,
      kind: input.kind,
      title: input.title,
      brief: input.brief,
      modelSelection: selection,
      status: "running",
      bounceCount: 0,
      maxBounces,
      ...(linkedIssue ? { issueId: linkedIssue.id } : {}),
      createdAt: now,
    };
    insertDelegation(db, delegation);
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
    const retitled = renameThreadRow(db, childThread.id, key);
    if (retitled) eventBus.publishSync({ kind: "thread.upserted", thread: retitled });
    const sendResult = yield* threads
      .sendTurn(childThread.id, { prompt: fullBrief, ...issueTurnAttachments(linkedIssue) })
      .pipe(Effect.result);
    if (sendResult._tag === "Failure") {
      eventBus.publishSync({
        kind: "agent.delegation.upserted",
        delegation: {
          ...delegation,
          status: "failed",
          resultSummary: sendResult.failure.message,
          completedAt: new Date().toISOString(),
        },
      });
      yield* threads.remove(childThread.id).pipe(Effect.ignore);
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: sendResult.failure.message,
      });
    }
    if (linkedIssue && input.agent) {
      const updatedIssue: AgentIssue = {
        ...linkedIssue,
        assignedThreadId: childThread.id,
        assignee:
          linkedIssue.assignee.kind === "unassigned"
            ? { kind: "agent", agentId: input.agent.id }
            : linkedIssue.assignee,
        state:
          linkedIssue.state === "backlog" || linkedIssue.state === "todo"
            ? "in_progress"
            : linkedIssue.state,
        updatedAt: now,
      };
      saveAutomaticIssueUpdate(db, eventBus, linkedIssue, updatedIssue, `when ${key} started`);
    }
    if (input.agent) {
      const refreshed = readAgentById(db, input.agent.id);
      if (refreshed) eventBus.publishSync({ kind: "agent.upserted", agent: refreshed });
    }
    return delegation;
  });

  const getProject = (projectId: Project["id"]) =>
    projects
      .get(projectId)
      .pipe(
        Effect.mapError(
          (err) => new AgentServiceError({ reason: "not-found", detail: err.message }),
        ),
      );

  const delegateTask = Effect.fn("AgentService.delegateTask")(function* (
    agentId: AgentId,
    input: DelegateAgentTaskInput,
    caller?: DelegationCaller,
  ) {
    const agent = yield* requireAgent(agentId);
    return yield* delegateCore({
      ...caller,
      parentThreadId: agent.primaryThreadId,
      project: yield* getProject(agent.projectId),
      agent,
      role: input.role,
      kind: input.kind,
      title: input.title,
      brief: input.brief,
      ...(input.runtime ? { runtime: input.runtime } : {}),
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.headBranch ? { headBranch: input.headBranch } : {}),
      ...(input.issueId ? { issueId: input.issueId } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.effort ? { effort: input.effort } : {}),
      ...(input.helperModels ? { helperModels: input.helperModels } : {}),
      ...(input.maxBounces !== undefined ? { maxBounces: input.maxBounces } : {}),
    });
  });

  const delegateFromThread = Effect.fn("AgentService.delegateFromThread")(function* (
    parentThreadId: ThreadId,
    input: CreateThreadDelegationInput,
    caller?: DelegationCaller,
  ) {
    const parentThread = readThreadById(db, parentThreadId);
    if (!parentThread)
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Thread "${parentThreadId}" was not found.`,
      });
    return yield* delegateCore({
      ...caller,
      parentThreadId: parentThread.id,
      project: yield* getProject(parentThread.projectId),
      agent: readAgentByPrimaryThreadId(db, parentThread.id),
      fallbackSelection: parentThread.modelSelection,
      role: input.role ?? "workhorse",
      kind: input.kind ?? "task",
      title: input.title,
      brief: input.brief,
      branch: input.branch ?? parentThread.branch,
      ...(input.headBranch ? { headBranch: input.headBranch } : {}),
      ...(input.runtime ? { runtime: input.runtime } : {}),
      ...(input.issueId ? { issueId: input.issueId } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerId ? { providerId: input.providerId } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.effort ? { effort: input.effort } : {}),
      ...(input.helperModels ? { helperModels: input.helperModels } : {}),
      ...(input.maxBounces !== undefined ? { maxBounces: input.maxBounces } : {}),
    });
  });

  const cancelExisting = Effect.fn("AgentService.cancelExistingDelegation")(function* (
    existing: AgentDelegation,
    reason?: string,
  ) {
    bounceOps.cancelForDelegation(existing.id, "Delegation canceled.", {
      restoreDelegation: false,
      ...(reason ? { answer: reason } : {}),
    });
    yield* threads.interrupt(existing.childThreadId).pipe(Effect.ignore);
    const latest = readDelegationByDelegationId(db, existing.id) ?? existing;
    if (latest.status !== "running" && latest.status !== "waiting_parent") return latest;
    const canceled: AgentDelegation = {
      ...latest,
      status: "canceled",
      resultSummary: latest.resultSummary ?? (reason ? `Canceled: ${reason}` : "Canceled by user."),
      completedAt: new Date().toISOString(),
    };
    updateDelegationRow(db, canceled);
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: canceled });
    wakeup.delegationLeftActive(existing.parentThreadId);
    if (existing.agentId) {
      const refreshed = readAgentById(db, existing.agentId);
      if (refreshed) eventBus.publishSync({ kind: "agent.upserted", agent: refreshed });
    }
    return canceled;
  });

  const cancelDelegationById = Effect.fn("AgentService.cancelDelegationById")(function* (
    delegationId: AgentDelegationId,
    reason?: string,
  ) {
    const existing = readDelegationByDelegationId(db, delegationId);
    if (!existing)
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Delegation "${delegationId}" was not found.`,
      });
    return yield* cancelExisting(existing, reason);
  });

  const cancelDelegation = Effect.fn("AgentService.cancelDelegation")(function* (
    agentId: AgentId,
    delegationId: AgentDelegationId,
  ) {
    yield* requireAgent(agentId);
    const existing = readDelegationById(db, agentId, delegationId);
    if (!existing)
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Delegation "${delegationId}" was not found.`,
      });
    return yield* cancelExisting(existing);
  });

  const assignIssue = Effect.fn("AgentService.assignIssue")(function* (
    agentId: AgentId,
    issueId: AgentIssueId,
    input?: AssignAgentIssueInput,
  ) {
    const agent = yield* requireAgent(agentId);
    const issue = readIssueById(db, agent.id, issueId);
    if (!issue)
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Issue "${issueId}" was not found.`,
      });
    if ((input?.mode ?? "pr") === "agent") {
      const updatedIssue: AgentIssue = {
        ...issue,
        assignedThreadId: agent.primaryThreadId,
        assignee: { kind: "agent", agentId: agent.id },
        state: issue.state === "backlog" || issue.state === "todo" ? "in_progress" : issue.state,
        updatedAt: new Date().toISOString(),
      };
      saveAutomaticIssueUpdate(
        db,
        eventBus,
        issue,
        updatedIssue,
        `when ${agent.name} took ownership`,
      );
      const prompt = [
        `Take ownership of issue **${issue.key}: ${issue.title}** (${issue.id}).`,
        ...(issue.description ? ["", issue.description] : []),
        ...describeIssueAttachments(db, issue),
        ...(input?.brief ? ["", `Guidance: ${input.brief}`] : []),
      ].join("\n");
      const turn = yield* sendAgentTurn(agentId, {
        prompt,
        ...issueTurnAttachments(issue),
        ...(input?.modelSelection ? { modelSelection: input.modelSelection } : {}),
      });
      return { mode: "agent", issue: updatedIssue, turn } satisfies AssignAgentIssueResult;
    }
    const delegation = yield* delegateTask(agentId, {
      role: input?.role ?? "workhorse",
      kind: "pr",
      title: `${issue.key}: ${issue.title}`,
      brief: input?.brief?.trim() || issue.description || issue.title,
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
    delegateTask,
    delegateFromThread,
    assignIssue,
    cancelDelegation,
    cancelDelegationById,
    messageDelegation: followUp.messageDelegation,
    runCheckIn,
    dispose: wakeup.dispose,
  };
};
