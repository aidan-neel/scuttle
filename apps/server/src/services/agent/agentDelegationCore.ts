import type { Database } from "bun:sqlite";
import type {
  Agent,
  AgentDelegation,
  AgentDelegationKind,
  AgentIssue,
  AgentModelRole,
  CreateThreadDelegationInput,
  ModelSelection,
  Project,
  ProviderKind,
  RuntimeMode,
  WorkerRuntimeMode,
} from "@scuttle/contracts";
import { AgentDelegationId, type AgentIssueId, type ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { CrewLimits } from "../../serverLimits.ts";
import type * as EventBus from "../EventBus.ts";
import type * as GitService from "../GitService.ts";
import type * as ProviderService from "../ProviderService.ts";
import type * as ThreadService from "../ThreadService.ts";
import { readThreadById, renameThreadRow } from "../threadStore.ts";
import {
  buildThreadDelegationBrief,
  resolveDelegationModelSelection,
} from "./agentBounceDispatcher.ts";
import {
  checkDelegationDepth,
  delegationDepth,
  MAX_DELEGATION_DEPTH,
  resolveSharedWorktree,
} from "./agentCrew.ts";
import { resolveWorkerBudget } from "./agentBudget.ts";
import { makeDelegationPolicy } from "./agentDelegationPolicy.ts";
import { describeIssueAttachments, issueTurnAttachments } from "./agentIssueAttachments.ts";
import { advanceLinkedIssue, saveAutomaticIssueUpdate } from "./agentIssueTransitions.ts";
import { buildDelegationBrief } from "./agentPrompts.ts";
import { supportedRuntime } from "./agentRuntime.ts";
import { listMemories, readAgentById } from "./agentStore.ts";
import {
  formatDelegationLink,
  insertDelegation,
  issueKeyPrefix,
  nextWorkKey,
  readIssueById,
} from "./agentWorkStore.ts";
import type { WorkerSlot, WorkerSlots } from "./agentWorkerSlots.ts";
import { AgentServiceError } from "./errors.ts";
import { listRoleModels } from "./roleModels.ts";
import { modelStackSection } from "./workerBrief.ts";

export interface DelegationRequest {
  readonly parentThreadId: ThreadId;
  readonly project: Project;
  readonly agent: Agent | null;
  readonly fallbackSelection?: ModelSelection;
  readonly role: AgentModelRole;
  readonly kind: AgentDelegationKind;
  readonly title: string;
  readonly brief: string;
  readonly runtime?: CreateThreadDelegationInput["runtime"];
  readonly runtimeMode?: WorkerRuntimeMode;
  readonly branch?: string;
  readonly headBranch?: string;
  readonly shareWorktreeWith?: string;
  readonly issueId?: AgentIssueId;
  readonly modelSelection?: ModelSelection;
  readonly providerId?: CreateThreadDelegationInput["providerId"];
  readonly model?: string;
  readonly effort?: CreateThreadDelegationInput["effort"];
  readonly helperModels?: ModelSelection["helperModels"];
  readonly maxBounces?: number;
  readonly maxTurns?: number;
  readonly maxCostUsd?: number;
  readonly callerProviderKind?: ProviderKind | null;
  readonly batchId?: string;
}

// Routine work should not pay for an advisor model that costs more than the worker.
const ROUTINE_ROLES: ReadonlySet<AgentModelRole> = new Set([
  "nano",
  "small",
  "medium",
  "fast",
  "workhorse",
]);

const withHelperDefault = (input: DelegationRequest, resolved: ModelSelection): ModelSelection => {
  const helperModels =
    input.helperModels ??
    resolved.helperModels ??
    (ROUTINE_ROLES.has(input.role) ? ("off" as const) : undefined);
  return helperModels === undefined ? resolved : { ...resolved, helperModels };
};

/** A worker never asks for approval less often than the thread that delegated it. */
const workerRuntimeMode = (
  requested: WorkerRuntimeMode | undefined,
  parent: RuntimeMode | undefined,
): WorkerRuntimeMode => (parent === "approval-required" ? parent : (requested ?? "auto"));

const rejected = (error: { readonly message: string }) =>
  new AgentServiceError({ reason: "rejected", detail: error.message });

export const makeAgentDelegationCore = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly providers: ProviderService.ProviderService["Service"];
  readonly threads: ThreadService.ThreadService["Service"];
  readonly git: GitService.GitService["Service"];
  readonly slots: WorkerSlots;
  readonly limits: CrewLimits;
  readonly delegationLeftActive: (parentThreadId: ThreadId) => void;
}) => {
  const { db, eventBus, providers, threads, git, slots, delegationLeftActive } = deps;

  const resolve = Effect.fn("AgentService.resolveDelegation")(function* (input: DelegationRequest) {
    const tooDeep = checkDelegationDepth(db, input.parentThreadId);
    if (tooDeep !== null)
      return yield* new AgentServiceError({ reason: "rejected", detail: tooDeep });
    const shared =
      input.shareWorktreeWith === undefined
        ? null
        : resolveSharedWorktree(db, {
            callerThreadId: input.parentThreadId,
            projectId: input.project.id,
            target: input.shareWorktreeWith,
            headBranch: input.headBranch,
            runtime: input.runtime,
          });
    if (shared?.kind === "invalid")
      return yield* new AgentServiceError({ reason: "invalid", detail: shared.detail });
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
    return { input, linkedIssue, resolved, runtime, shared };
  });

  const create = Effect.fn("AgentService.createDelegation")(function* (
    plan: Effect.Success<ReturnType<typeof resolve>>,
    slot: WorkerSlot,
  ) {
    const { input, linkedIssue, resolved, runtime, shared } = plan;
    const selection = withHelperDefault(input, resolved);
    const maxBounces = input.maxBounces ?? 3;
    const delegationId = AgentDelegationId.make(crypto.randomUUID());
    const childThread = yield* threads
      .createIdle({
        projectId: input.project.id,
        title: input.title,
        runtime,
        branch: shared?.branch ?? (input.branch?.trim() || input.project.defaultBranch),
        modelSelection: resolved,
        runtimeMode: workerRuntimeMode(
          input.runtimeMode,
          readThreadById(db, input.parentThreadId)?.runtimeMode,
        ),
        setupWorktree: runtime === "worktree" && shared === null,
        headBranch: input.headBranch,
        worktreePath: shared?.worktreePath,
      })
      .pipe(Effect.mapError(rejected));

    const key = nextWorkKey(db, input.project.threadCode ?? issueKeyPrefix(input.project.name));
    const crew = {
      isWorktree: runtime === "worktree",
      sharedBranch: shared?.branch,
      crewSection: modelStackSection({
        roles: listRoleModels(db, input.project.id, input.agent),
        canDelegate: delegationDepth(db, input.parentThreadId) + 1 < MAX_DELEGATION_DEPTH,
        isWorktree: runtime === "worktree",
      }),
    };
    const prompt = input.agent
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
          ...crew,
        })
      : buildThreadDelegationBrief({
          project: input.project,
          delegationId,
          maxBounces,
          kind: input.kind,
          title: input.title,
          brief: input.brief,
          ...crew,
        });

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
      budget: resolveWorkerBudget(input, deps.limits),
      ...(linkedIssue ? { issueId: linkedIssue.id } : {}),
      createdAt: new Date().toISOString(),
    };
    insertDelegation(db, delegation, input.batchId);
    slot.release();
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
    const retitled = renameThreadRow(db, childThread.id, key);
    if (retitled) eventBus.publishSync({ kind: "thread.upserted", thread: retitled });
    return { input, delegation, turn: { prompt, ...issueTurnAttachments(linkedIssue) } };
  });

  const start = Effect.fn("AgentService.startDelegation")(function* (
    created: Effect.Success<ReturnType<typeof create>>,
  ) {
    const { input, delegation, turn } = created;
    const { childThreadId, key } = delegation;
    const sendResult = yield* threads.sendTurn(childThreadId, turn).pipe(Effect.result);
    if (sendResult._tag === "Failure") {
      const failed: AgentDelegation = {
        ...delegation,
        status: "failed",
        resultSummary: sendResult.failure.message,
        completedAt: new Date().toISOString(),
      };
      eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: failed });
      yield* threads.remove(childThreadId).pipe(Effect.ignore);
      // Workers that settled while this one counted as active were still waiting on it.
      advanceLinkedIssue(db, eventBus, failed);
      delegationLeftActive(delegation.parentThreadId);
      return yield* rejected(sendResult.failure);
    }
    const linkedIssue =
      delegation.issueId && input.agent
        ? readIssueById(db, input.agent.id, delegation.issueId)
        : null;
    if (linkedIssue && input.agent) {
      const updatedIssue: AgentIssue = {
        ...linkedIssue,
        assignedThreadId: childThreadId,
        assignee:
          linkedIssue.assignee.kind === "unassigned"
            ? { kind: "agent", agentId: input.agent.id }
            : linkedIssue.assignee,
        state:
          linkedIssue.state === "backlog" || linkedIssue.state === "todo"
            ? "in_progress"
            : linkedIssue.state,
        updatedAt: new Date().toISOString(),
      };
      saveAutomaticIssueUpdate(db, eventBus, linkedIssue, updatedIssue, `when ${key} started`);
    }
    if (input.agent) {
      const refreshed = readAgentById(db, input.agent.id);
      if (refreshed) eventBus.publishSync({ kind: "agent.upserted", agent: refreshed });
    }
    return delegation;
  });

  const delegate = Effect.fn("AgentService.delegateCore")(function* (input: DelegationRequest) {
    const plan = yield* resolve(input);
    const created = yield* slots.withSlot((slot) => create(plan, slot));
    return yield* start(created);
  });

  return { resolve, create, start, delegate, withSlots: slots.withSlots };
};

export type DelegationPlan = Effect.Success<ReturnType<AgentDelegationCore["resolve"]>>;
export type AgentDelegationCore = ReturnType<typeof makeAgentDelegationCore>;
