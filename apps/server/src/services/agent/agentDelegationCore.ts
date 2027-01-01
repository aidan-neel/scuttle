import { markStarted } from "./workerStarted.ts";
import { queueDetails, saveDispatch } from "./workerQueueStore.ts";
import type { makeWorkerStartup, StartupDeps } from "./workerStartup.ts";
import { saveWorktreeStart } from "./workerWorktreeStore.ts";
import { activeTriage, activeWorkers, automationWorker, recordWorker } from "../schedule/triage.ts";
import type { Database } from "bun:sqlite";
import type {
  Agent,
  AgentDelegation,
  AgentDelegationKind,
  AgentIssue,
  AgentModelRole,
  CreateThreadDelegationInput,
  ModelFallback,
  ModelSelection,
  Project,
  ProviderKind,
  RuntimeMode,
  WorkerRuntimeMode,
} from "@scuttle/contracts";
import { stricterRuntimeMode } from "@scuttle/contracts";
import { AgentDelegationId, AgentId, type AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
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
import { makeDelegationPolicy } from "./agentDelegationPolicy.ts";
import { describeIssueAttachments, issueTurnAttachments } from "./agentIssueAttachments.ts";
import { advanceLinkedIssue } from "./agentIssueTransitions.ts";
import { buildDelegationBrief } from "./agentPrompts.ts";
import { supportedRuntime } from "./agentRuntime.ts";
import { listMemories, readAgentByPrimaryThreadId } from "./agentStore.ts";
import { makeTrackingIssue } from "./agentTrackingIssue.ts";
import {
  formatDelegationLink,
  insertDelegation,
  issueKeyPrefix,
  nextWorkKey,
  readAgentIdForThread,
  readIssueById,
} from "./agentWorkStore.ts";
import type { WorkerSlot, WorkerSlots } from "./agentWorkerSlots.ts";
import { AgentServiceError, notFound } from "./errors.ts";
import { saveModelFallback } from "./modelFallbackStore.ts";
import { listRoleModels, readRoleTierSize } from "./roleModels.ts";
import { modelStackSection } from "./workerBrief.ts";

export interface DelegationRequest {
  readonly backgroundWorktree?: boolean;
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
  /** The caller named `branch` itself, instead of inheriting its parent's. */
  readonly requireBase?: boolean;
  readonly headBranch?: string;
  readonly shareWorktreeWith?: string;
  readonly issueId?: AgentIssueId;
  readonly allowSecondWorker?: boolean;
  readonly modelSelection?: ModelSelection;
  readonly providerId?: CreateThreadDelegationInput["providerId"];
  readonly model?: string;
  readonly effort?: CreateThreadDelegationInput["effort"];
  readonly helperModels?: ModelSelection["helperModels"];
  readonly maxBounces?: number;
  readonly callerProviderKind?: ProviderKind | null;
  readonly batchId?: string;
  readonly modelFallback?: ModelFallback | undefined;
}

// Routine work should not pay for an advisor model that costs more than the worker.
const ROUTINE_ROLES: ReadonlySet<AgentModelRole> = new Set([
  "exploration",
  "verification",
  "worker",
  "coding",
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

/** A worker inherits its parent's mode and never runs looser than it. */
const workerRuntimeMode = (
  requested: WorkerRuntimeMode | undefined,
  parent: RuntimeMode | undefined,
): RuntimeMode =>
  parent === undefined
    ? (requested ?? "full-access")
    : stricterRuntimeMode(requested ?? parent, parent);

const rejected = (error: { readonly message: string }) =>
  new AgentServiceError({ reason: "rejected", detail: error.message });

export const makeAgentDelegationCore = (deps: {
  readonly startup: ReturnType<typeof makeWorkerStartup>;
  readonly worktrees: StartupDeps["worktrees"];
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly providers: ProviderService.ProviderService["Service"];
  readonly threads: ThreadService.ThreadService["Service"];
  readonly git: GitService.GitService["Service"];
  readonly slots: WorkerSlots;
  readonly delegationLeftActive: (parentThreadId: ThreadId) => void;
}) => {
  const { db, eventBus, providers, threads, git, slots, delegationLeftActive } = deps;

  /** A dispatch that names no model runs on its role's seat, so it can fall back from there. */
  const roleFallback = (input: DelegationRequest): ModelFallback | undefined => {
    if (input.modelSelection || input.providerId || input.model) return undefined;
    const size = readRoleTierSize(db, input.project.id, input.agent, input.role);
    return size && { size, ruledOut: [], ...omitUndefined({ effort: input.effort }) };
  };

  const resolve = Effect.fn("AgentService.resolveDelegation")(function* (input: DelegationRequest) {
    const automation = activeTriage(db, input.parentThreadId);
    if (automationWorker(db, input.parentThreadId))
      return yield* rejected(new Error("Automation workers cannot delegate."));
    const issue = automation?.issues.find((i) => i.id === input.issueId);
    if (automation) {
      if (!issue || automation.config.action !== "fix")
        return yield* rejected(
          new Error("Fixes require an issue in the current automation batch."),
        );
      input = {
        ...input,
        modelSelection: automation.config.workerModel,
        modelFallback: undefined,
        brief:
          input.brief +
          "\nRequired verification: " +
          automation.config.verification.join(", ") +
          ". Do not merge the PR. Never enable auto-merge. Stop after opening the PR and reporting evidence.",
      };
    }
    const tooDeep = checkDelegationDepth(db, input.parentThreadId);
    if (tooDeep !== null) {
      return yield* new AgentServiceError({ reason: "rejected", detail: tooDeep });
    }

    yield* Effect.try({
      try: () => threads.runs.admitWorker(input.parentThreadId, input),
      catch: (error) => rejected(error instanceof Error ? error : new Error(String(error))),
    });

    if (input.shareWorktreeWith)
      yield* deps.startup.waitForWorker(input.parentThreadId, input.shareWorktreeWith, {
        allowProjectMismatch: true,
      });
    const shared =
      input.shareWorktreeWith === undefined
        ? null
        : resolveSharedWorktree(db, {
            callerThreadId: input.parentThreadId,
            projectId: input.project.id,
            projectName: input.project.name,
            target: input.shareWorktreeWith,
            headBranch: input.headBranch,
            runtime: input.runtime,
          });
    if (shared?.kind === "invalid") {
      return yield* new AgentServiceError({ reason: "invalid", detail: shared.detail });
    }

    let linkedIssue: AgentIssue | null = null;
    if (input.issueId && input.agent) {
      linkedIssue = readIssueById(db, issue?.agentId ?? input.agent.id, input.issueId);
      if (!linkedIssue) return yield* notFound("Issue", input.issueId);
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
      explicitSelection: input.modelSelection,
      providerId: input.providerId,
      model: input.model || undefined,
      effort: input.effort,
    });
    if ("missingProviderId" in resolved) {
      return yield* notFound("Provider", resolved.missingProviderId);
    }
    const antigravityBlocked = policy.check(resolved);
    if (antigravityBlocked !== null) {
      return yield* new AgentServiceError({ reason: "rejected", detail: antigravityBlocked });
    }

    const background =
      input.backgroundWorktree &&
      !input.project.environment &&
      !input.project.isScratch &&
      !automation &&
      !shared &&
      input.runtime !== "local";
    const threadId = ThreadId.make(crypto.randomUUID());
    const base = input.branch?.trim() || input.project.defaultBranch;
    const planned = background
      ? yield* deps.worktrees
          .planWorker({
            project: input.project,
            threadId,
            titleHint: input.title,
            baseBranch: base,
            requireBase: input.requireBase,
            branch: input.headBranch,
          })
          .pipe(Effect.mapError(rejected))
      : null;
    const runtime = background
      ? planned
        ? "worktree"
        : "local"
      : yield* supportedRuntime(git, input.project.path, input.runtime ?? "worktree");
    if (input.headBranch && runtime !== "worktree") {
      return yield* new AgentServiceError({
        reason: "invalid",
        detail: "headBranch needs the worktree runtime in a Git repository with a commit.",
      });
    }
    if (input.requireBase && runtime === "worktree" && !shared)
      yield* deps.worktrees.checkBase(input.project, base).pipe(Effect.mapError(rejected));
    const tracking = linkedIssue ? null : makeTrackingIssue(db, eventBus, input);
    return {
      input,
      linkedIssue,
      tracking,
      resolved,
      modelFallback: input.modelFallback ?? roleFallback(input),
      runtime,
      shared,
      automation,
      planned,
      threadId,
      base,
    } as const;
  });

  const create = Effect.fn("AgentService.createDelegation")(function* (
    plan: Effect.Success<ReturnType<typeof resolve>>,
    slot: WorkerSlot,
  ) {
    const { input, resolved, runtime, shared, tracking } = plan;
    const selection = withHelperDefault(input, resolved);
    const maxBounces = input.maxBounces ?? 3;
    const delegationId = AgentDelegationId.make(crypto.randomUUID());
    const planned =
      plan.planned ??
      (slot.reason && runtime === "worktree" && !shared
        ? yield* deps.worktrees
            .planWorker({
              project: input.project,
              threadId: plan.threadId,
              titleHint: input.title,
              baseBranch: plan.base,
              requireBase: input.requireBase,
              branch: input.headBranch,
            })
            .pipe(Effect.mapError(rejected))
        : null);
    if (slot.reason && runtime === "worktree" && !shared && !planned)
      return yield* rejected(new Error("Cannot plan worker checkout."));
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
        plannedWorktree: planned
          ? {
              threadId: plan.threadId,
              branch: planned.branch,
              worktreePath: planned.worktreePath,
            }
          : undefined,
        requireBase: input.requireBase,
        setupWorktree: runtime === "worktree" && shared === null,
        headBranch: input.headBranch,
        worktreePath: shared?.worktreePath,
        spawned: true,
      })
      .pipe(Effect.mapError(rejected));

    // The issue takes its key first, since the work key counts existing issue and worker rows.
    const tracked = plan.linkedIssue ?? tracking?.issue() ?? null;
    if (tracked instanceof AgentServiceError) {
      yield* threads.remove(childThread.id).pipe(Effect.ignore);
      return yield* tracked;
    }
    const linkedIssue = tracked;

    if (plan.automation) {
      const current = activeTriage(db, input.parentThreadId);
      if (
        !current ||
        current.id !== plan.automation.id ||
        activeWorkers(db, current.workers) >= current.config.maxWorkers
      ) {
        yield* threads.remove(childThread.id).pipe(Effect.ignore);
        return yield* rejected(
          new Error("Automation ended or worker limit reached. Retry when a worker settles."),
        );
      }
    }
    const key = nextWorkKey(db, input.project.threadCode ?? issueKeyPrefix(input.project.name));
    const crew = {
      role: input.role,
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
          project: input.project,
          agent: input.agent,
          delegationId,
          maxBounces,
          kind: input.kind,
          title: input.title,
          brief: input.brief,
          pinnedMemories: listMemories(db, input.agent.id, 30).filter((m) => m.pinned),
          issue: linkedIssue,
          issueIsTracking: plan.linkedIssue === null && linkedIssue !== null,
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

    const ownerId =
      input.agent?.id ??
      readAgentByPrimaryThreadId(db, input.parentThreadId)?.id ??
      readAgentIdForThread(db, input.parentThreadId);
    const agentId = ownerId ? AgentId.make(ownerId) : undefined;
    const delegation: AgentDelegation = {
      id: delegationId,
      ...(agentId ? { agentId } : {}),
      parentThreadId: input.parentThreadId,
      childThreadId: childThread.id,
      key,
      link: formatDelegationLink({ key, title: input.title, childThreadId: childThread.id }),
      role: input.role,
      kind: input.kind,
      title: input.title,
      brief: input.brief,
      modelSelection: selection,
      ...omitUndefined({ modelFallback: plan.modelFallback }),
      status: slot.reason ? "queued" : "running",
      starting: !slot.reason && !!plan.planned,
      bounceCount: 0,
      maxBounces,
      ...(linkedIssue ? { issueId: linkedIssue.id } : {}),
      createdAt: new Date().toISOString(),
    };
    const turn = { prompt, ...issueTurnAttachments(linkedIssue) };
    const retitled = db.transaction(() => {
      insertDelegation(db, delegation, input.batchId);
      if (plan.modelFallback) saveModelFallback(db, delegation.id, plan.modelFallback);
      if (slot.reason)
        saveDispatch(db, delegation.id, slot.reason, {
          turn,
          automated: !!plan.automation,
          checkout: planned
            ? {
                base: plan.base,
                ...(input.requireBase ? { requireBase: true } : {}),
                ...(input.headBranch ? { head: input.headBranch } : {}),
              }
            : null,
        });
      else if (plan.planned) saveWorktreeStart(db, delegation.id, { kind: "preparing" });
      if (plan.automation) recordWorker(db, plan.automation.id, childThread.id);
      return renameThreadRow(db, childThread.id, key);
    })();
    slot.release();
    const worker = slot.reason ? { ...delegation, ...queueDetails(db, delegation.id) } : delegation;
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: worker });
    if (retitled) eventBus.publishSync({ kind: "thread.upserted", thread: retitled });
    if (retitled?.captainThreadId)
      eventBus.publishSync({ kind: "thread.captain.changed", threadId: retitled.captainThreadId });
    return {
      delegation: worker,
      automated: !!plan.automation,
      turn,
    };
  });

  const start = Effect.fn("AgentService.startDelegation")(function* (
    created: Effect.Success<ReturnType<typeof create>>,
  ) {
    const { delegation, turn } = created;
    if (delegation.status === "queued") return delegation;
    const { childThreadId } = delegation;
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
    return markStarted(db, eventBus, created.delegation, created.automated);
  });

  const delegate = Effect.fn("AgentService.delegateCore")(function* (input: DelegationRequest) {
    const plan = yield* resolve(input);
    const created = yield* slots.withSlot(input.parentThreadId, (slot) => create(plan, slot));
    if (created.delegation.status === "queued" || !plan.planned) return yield* start(created);
    markStarted(db, eventBus, created.delegation, created.automated);
    yield* deps.startup.start(
      created.delegation,
      plan.planned,
      input.project,
      plan.base,
      created.turn,
    );
    return created.delegation;
  });

  const trackRound = (request: DelegationRequest) => makeTrackingIssue(db, eventBus, request);

  return { resolve, create, start, delegate, trackRound, withSlots: slots.withSlots };
};

export type DelegationPlan = Effect.Success<ReturnType<AgentDelegationCore["resolve"]>>;
export type AgentDelegationCore = ReturnType<typeof makeAgentDelegationCore>;
