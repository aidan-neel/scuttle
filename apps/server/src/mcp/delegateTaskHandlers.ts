import { activeTriage } from "../services/schedule/triage.ts";
import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import { type AgentDelegation, isMultiSeatRole } from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readIssueById, readIssueByKey } from "../services/agent/agentIssueStore.ts";
import {
  formatDelegationLink,
  listDelegations,
  readAgentIdForThread,
} from "../services/agent/agentWorkStore.ts";
import type * as AgentService from "../services/AgentService.ts";
import { isInboundParentThread } from "../services/environment/remote/inboundParents.ts";
import { readCallerProviderKind } from "../services/antigravityOrchestration.ts";
import type * as ModelTierService from "../services/ModelTierService.ts";
import { resolveProject } from "../services/projectResolve.ts";
import * as ProjectService from "../services/ProjectService.ts";
import type * as ProviderService from "../services/ProviderService.ts";
import { readThreadById } from "../services/threadStore.ts";
import type * as UsageLimitService from "../services/UsageLimitService.ts";
import { describeSetupFailure } from "../services/worktree/gitWorktree.ts";
import type * as WorktreeService from "../services/WorktreeService.ts";
import type { DelegateSeatsMcpInput, DelegateTaskMcpInput } from "./delegateTaskArgs.ts";
import {
  pathsMissingFromWorktree,
  unseenChanges,
  uncommittedWorkWarnings,
} from "./delegationBriefPaths.ts";
import type {
  DelegateTaskMcpResult,
  DelegateSeatsMcpResult,
  DelegationWarning,
  ModelSource,
} from "./delegationMcpTypes.ts";
import {
  fallBackOnQuota,
  fallthroughWarning,
  pickModel,
  pickSeats,
  singleSeatWarning,
} from "./delegationModels.ts";
import { linkedIssueRef, threadLocation } from "./delegationRows.ts";
import { unknownIssueMessage } from "./issueRefs.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

const run = Effect.runPromise;

const modelChoiceWarnings = (
  source: ModelSource,
  input: DelegateTaskMcpInput,
  delegation: AgentDelegation,
): ReadonlyArray<DelegationWarning> => {
  if (source === "agent-default") {
    const message = fallthroughWarning(input.role, delegation.modelSelection);
    return [{ code: "model_fallthrough", message }];
  }
  if (isMultiSeatRole(input.role)) {
    const message = `providerId and model pick one worker. Leave them out to start every ${input.role} seat.`;
    return [{ code: "single_seat", message }];
  }
  return [];
};

const helperModelsWarnings = (
  input: DelegateTaskMcpInput,
  delegation: AgentDelegation,
): ReadonlyArray<DelegationWarning> => {
  const { providerKind } = delegation.modelSelection;
  if (!input.helperModels || providerKind === "claude") return [];
  const message = `helperModels only applies to Claude workers; ${providerKind} ignores it.`;
  return [{ code: "helper_models_ignored", message }];
};

export const makeDelegateTaskHandlers = (deps: {
  readonly db: Database;
  readonly projects: ProjectService.ProjectService["Service"];
  readonly provSvc: ProviderService.ProviderService["Service"];
  readonly agentSvc: AgentService.AgentService["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly modelTiers: ModelTierService.ModelTierService["Service"];
  readonly usageLimits: UsageLimitService.UsageLimitService["Service"];
}) => {
  const { db, provSvc, agentSvc, worktrees } = deps;

  const uncommittedWarnings = async (
    parentThreadId: string,
    childThreadId: string,
    brief: string,
    requestedBase: string | undefined,
  ) => {
    const child = readThreadById(db, Ids.ThreadId.make(childThreadId));
    const parent = readThreadById(db, Ids.ThreadId.make(parentThreadId));
    if (child?.projectId !== parent?.projectId) return [];
    const project = db
      .query<{ readonly path: string; readonly default_branch: string }, [string]>(
        "SELECT path, default_branch FROM projects WHERE id = ?",
      )
      .get(child?.projectId ?? "");
    if (!child?.worktreePath || !project) return [];
    const projectPath = project.path;
    // After a handoff the parent's changes live in its new worktree before its cwd catches up.
    const ownCheckout =
      parent?.runtime === "worktree" &&
      parent.worktreePath &&
      NodeFS.existsSync(parent.worktreePath)
        ? parent.worktreePath
        : (parent?.cwd ?? projectPath);
    const unseen = unseenChanges(
      await run(worktrees.localChanges(ownCheckout)),
      await run(worktrees.localChanges(child.worktreePath)),
    );
    return uncommittedWorkWarnings({
      checkout: ownCheckout,
      unseen,
      base:
        unseen.length > 0
          ? await run(
              worktrees.describeHead(child.worktreePath, requestedBase ?? project.default_branch),
            )
          : undefined,
      missing: pathsMissingFromWorktree({
        brief,
        sources: [...new Set([ownCheckout, projectPath])],
        worktreePath: child.worktreePath,
      }),
    });
  };

  const workerSetupWarnings = (childThreadId: string): ReadonlyArray<DelegationWarning> => {
    const path = readThreadById(db, Ids.ThreadId.make(childThreadId))?.worktreePath;
    const setup = path ? worktrees.setupResult(path) : undefined;
    const failure = setup ? describeSetupFailure(setup) : null;
    return failure === null
      ? []
      : [{ code: "setup_failed", message: `In the worker's worktree: ${failure}` }];
  };

  const branchMismatchWarnings = (
    childThreadId: Ids.ThreadId,
    parentThreadId: string,
    input: DelegateTaskMcpInput,
  ): ReadonlyArray<DelegationWarning> => {
    const requested = input.branch?.trim();
    const parent = readThreadById(db, Ids.ThreadId.make(parentThreadId));
    if (parent?.projectId !== readThreadById(db, childThreadId)?.projectId) return [];
    const current = parent?.branch;
    if (!requested || !current || requested === current || input.shareWorktreeWith) return [];
    return [
      {
        code: "branch_mismatch",
        message: `The worker was cut from branch "${requested}", but your current checkout branch is "${current}". If that branch came from a memory or an earlier turn, it may be stale: cancel this worker and delegate again with branch "${current}".`,
      },
    ];
  };

  const resolveIssueId = (agentId: string, ref: string) => {
    const issue =
      readIssueById(db, agentId, ref) ?? readIssueByKey(db, agentId, ref.trim().toUpperCase());
    if (!issue) {
      const workers = listDelegations(db, agentId, Number.MAX_SAFE_INTEGER);
      const linked = workers.flatMap((worker) => {
        const linkedIssue = worker.issueId ? readIssueById(db, agentId, worker.issueId) : null;
        return linkedIssue ? [linkedIssue] : [];
      });
      throw new Error(unknownIssueMessage(ref, workers, linked));
    }
    return issue.id;
  };

  const describeDelegated = async (
    session: McpSessionContext,
    input: DelegateTaskMcpInput,
    delegation: AgentDelegation,
    modelSource: ModelSource,
    modelWarnings: ReadonlyArray<DelegationWarning> = [],
  ): Promise<DelegateTaskMcpResult> => {
    // Without an agent the worker branches from the delegator's own branch.
    const requestedBase =
      input.branch ??
      (delegation.agentId
        ? undefined
        : readThreadById(db, Ids.ThreadId.make(session.threadId))?.branch);
    const warnings: ReadonlyArray<DelegationWarning> = [
      ...modelWarnings,
      ...(await uncommittedWarnings(
        session.threadId,
        delegation.childThreadId,
        input.brief,
        requestedBase,
      )),
      ...workerSetupWarnings(delegation.childThreadId),
      ...branchMismatchWarnings(delegation.childThreadId, session.threadId, input),
      ...helperModelsWarnings(input, delegation),
    ];
    const issue = linkedIssueRef(db, delegation.agentId, delegation.issueId);

    return {
      delegationId: delegation.id,
      childThreadId: delegation.childThreadId,
      ...omitUndefined({ key: delegation.key }),
      status: delegation.status,
      title: delegation.title,
      link: formatDelegationLink(delegation),
      providerId: delegation.modelSelection.providerId,
      model: delegation.modelSelection.model,
      ...omitUndefined({ effort: delegation.modelSelection.effort }),
      modelSource,
      ...omitUndefined({ helperModels: delegation.modelSelection.helperModels }),
      ...threadLocation(db, delegation.childThreadId),
      ...omitUndefined({ issue }),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  };

  const resolveTarget = async (input: DelegateTaskMcpInput) => {
    const target = input.projectId
      ? resolveProject({ kind: "id", projectId: Ids.ProjectId.make(input.projectId) })
      : input.cwd
        ? resolveProject({ kind: "cwd", cwd: input.cwd, create: false })
        : input.scratch
          ? resolveProject({ kind: "scratch" })
          : undefined;
    if (!target) return undefined;
    const resolved = await run(
      target.pipe(Effect.provideService(ProjectService.ProjectService, deps.projects)),
    );
    if (resolved.kind === "unresolved") throw new Error(resolved.message);
    return resolved.project.id;
  };

  const taskFor = async (session: McpSessionContext, input: DelegateTaskMcpInput) => {
    const agentId = session.agentId ?? readAgentIdForThread(db, session.threadId) ?? undefined;
    return {
      agentId: agentId ? Ids.AgentId.make(agentId) : undefined,
      task: {
        kind: input.kind ?? "task",
        title: input.title,
        brief: input.brief,
        ...omitUndefined({
          projectId: await resolveTarget(input),
          runtime: input.runtime,
          runtimeMode: input.runtimeMode,
          branch: input.branch || undefined,
          headBranch: input.headBranch || undefined,
          shareWorktreeWith: input.shareWorktreeWith || undefined,
          helperModels: input.helperModels,
        }),
        ...(agentId && input.issueId
          ? {
              issueId: resolveIssueId(
                activeTriage(db, session.threadId)?.issues.find(
                  (i) => i.id === input.issueId || i.key === input.issueId,
                )?.agentId ?? agentId,
                input.issueId,
              ),
            }
          : {}),
      },
    } as const;
  };

  const delegateTask = async (
    session: McpSessionContext,
    input: DelegateTaskMcpInput,
  ): Promise<DelegateTaskMcpResult> => {
    const callerProviderKind = readCallerProviderKind(db, session);
    const caller = {
      callerProviderKind: callerProviderKind ?? null,
      callerThreadId: Ids.ThreadId.make(session.threadId),
    };
    const picked = pickModel(
      db,
      session,
      input,
      await run(provSvc.listSnapshots()),
      callerProviderKind,
    );
    const choice = await run(fallBackOnQuota(deps, picked, input.effort));
    const { agentId, task } = await taskFor(session, input);
    const request = {
      ...task,
      role: input.role ?? "medium",
      ...(choice.selection
        ? { modelSelection: choice.selection }
        : input.effort
          ? { effort: input.effort }
          : {}),
    } as const;
    const delegation = await run(
      agentId
        ? agentSvc.delegateTask(agentId, request, caller)
        : agentSvc.delegateFromThread(Ids.ThreadId.make(session.threadId), request, caller),
    );
    return describeDelegated(session, input, delegation, choice.source, [
      ...modelChoiceWarnings(choice.source, input, delegation),
      ...(choice.warning ? [choice.warning] : []),
    ]);
  };

  const delegateSeats = async (
    session: McpSessionContext,
    input: DelegateSeatsMcpInput,
  ): Promise<DelegateSeatsMcpResult> => {
    const inbound = isInboundParentThread(db, session.threadId);
    const choice = pickSeats(db, session, input, await run(provSvc.listSnapshots()), inbound);
    const { agentId, task } = await taskFor(session, input);
    const { delegations, failures } = await run(
      agentSvc.delegateSeats(
        agentId
          ? { kind: "agent", agentId }
          : { kind: "thread", threadId: Ids.ThreadId.make(session.threadId) },
        {
          ...task,
          role: input.role,
          seats: choice.seats,
          ...omitUndefined({ effort: input.effort }),
        },
        {
          callerProviderKind: readCallerProviderKind(db, session) ?? null,
          callerThreadId: Ids.ThreadId.make(session.threadId),
        },
      ),
    );
    const described = await Promise.all(
      delegations.map((delegation) => describeDelegated(session, input, delegation, choice.source)),
    );
    const seatFailures = [...choice.failures, ...failures];
    const warnings: ReadonlyArray<DelegationWarning> = [
      ...choice.warnings,
      ...(choice.seats.length + choice.failures.length < 2
        ? [
            {
              code: "single_seat" as const,
              message: singleSeatWarning(input.role, described[0]?.model),
            },
          ]
        : []),
      ...seatFailures.map(({ seat, message }) => ({
        code: "seat_failed" as const,
        message: `Seat "${seat}" did not start: ${message}`,
      })),
    ];
    return {
      multiSeat: true,
      ...(inbound ? { failures: seatFailures } : {}),
      role: input.role,
      delegations: described,
      links: described.map((result) => result.link),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  };

  return { delegateTask, delegateSeats };
};
