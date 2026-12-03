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
import { readCallerProviderKind } from "../services/antigravityOrchestration.ts";
import type * as ProviderService from "../services/ProviderService.ts";
import { readThreadById } from "../services/threadStore.ts";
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
import { fallthroughWarning, pickModel, pickSeats, singleSeatWarning } from "./delegationModels.ts";
import { linkedIssueRef, threadLocation } from "./delegationRows.ts";
import { unknownIssueMessage } from "./issueRefs.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

const run = Effect.runPromise;

export const makeDelegateTaskHandlers = (deps: {
  readonly db: Database;
  readonly provSvc: ProviderService.ProviderService["Service"];
  readonly agentSvc: AgentService.AgentService["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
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
    parentThreadId: string,
    input: DelegateTaskMcpInput,
  ): ReadonlyArray<DelegationWarning> => {
    const requested = input.branch?.trim();
    const current = readThreadById(db, Ids.ThreadId.make(parentThreadId))?.branch;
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
      const linked = workers.flatMap((w) => {
        const linkedIssue = w.issueId ? readIssueById(db, agentId, w.issueId) : null;
        return linkedIssue ? [linkedIssue] : [];
      });
      throw new Error(unknownIssueMessage(ref, workers, linked));
    }
    return issue.id;
  };

  const describeDelegated = async (
    ctx: McpSessionContext,
    input: DelegateTaskMcpInput,
    d: AgentDelegation,
    modelSource: ModelSource,
    modelWarnings: ReadonlyArray<DelegationWarning> = [],
  ): Promise<DelegateTaskMcpResult> => {
    const issue = linkedIssueRef(db, d.agentId, d.issueId);
    const warnings: ReadonlyArray<DelegationWarning> = [
      ...modelWarnings,
      ...(await uncommittedWarnings(
        ctx.threadId,
        d.childThreadId,
        input.brief,
        // Without an agent the worker branches from the delegator's own branch.
        input.branch ??
          (d.agentId ? undefined : readThreadById(db, Ids.ThreadId.make(ctx.threadId))?.branch),
      )),
      ...workerSetupWarnings(d.childThreadId),
      ...branchMismatchWarnings(ctx.threadId, input),
      ...(input.helperModels && d.modelSelection.providerKind !== "claude"
        ? [
            {
              code: "helper_models_ignored" as const,
              message: `helperModels only applies to Claude workers; ${d.modelSelection.providerKind} ignores it.`,
            },
          ]
        : []),
    ];
    return {
      delegationId: d.id,
      childThreadId: d.childThreadId,
      ...(d.key !== undefined ? { key: d.key } : {}),
      status: d.status,
      title: d.title,
      link: formatDelegationLink(d),
      providerId: d.modelSelection.providerId,
      model: d.modelSelection.model,
      ...(d.modelSelection.effort ? { effort: d.modelSelection.effort } : {}),
      modelSource,
      ...(d.modelSelection.helperModels ? { helperModels: d.modelSelection.helperModels } : {}),
      ...threadLocation(db, d.childThreadId),
      ...(issue ? { issue } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  };

  const taskFor = (ctx: McpSessionContext, input: DelegateTaskMcpInput) => {
    const agentId = ctx.agentId ?? readAgentIdForThread(db, ctx.threadId) ?? undefined;
    return {
      agentId: agentId ? Ids.AgentId.make(agentId) : undefined,
      task: {
        kind: input.kind ?? "task",
        title: input.title,
        brief: input.brief,
        ...(input.runtime ? { runtime: input.runtime } : {}),
        ...(input.runtimeMode ? { runtimeMode: input.runtimeMode } : {}),
        ...(input.branch ? { branch: input.branch } : {}),
        ...(input.headBranch ? { headBranch: input.headBranch } : {}),
        ...(input.shareWorktreeWith ? { shareWorktreeWith: input.shareWorktreeWith } : {}),
        ...(input.helperModels ? { helperModels: input.helperModels } : {}),
        ...(input.maxTurns !== undefined ? { maxTurns: input.maxTurns } : {}),
        ...(input.maxCostUsd !== undefined ? { maxCostUsd: input.maxCostUsd } : {}),
        ...(agentId && input.issueId ? { issueId: resolveIssueId(agentId, input.issueId) } : {}),
      },
    } as const;
  };

  const delegateTask = async (
    ctx: McpSessionContext,
    input: DelegateTaskMcpInput,
  ): Promise<DelegateTaskMcpResult> => {
    const callerProviderKind = readCallerProviderKind(db, ctx);
    const caller = {
      callerProviderKind: callerProviderKind ?? null,
      callerThreadId: Ids.ThreadId.make(ctx.threadId),
    };
    const choice = pickModel(
      db,
      ctx,
      input,
      await run(provSvc.listSnapshots()),
      callerProviderKind,
    );
    const sel = choice.selection;
    const { agentId, task } = taskFor(ctx, input);
    const request = {
      ...task,
      role: input.role ?? "medium",
      ...(sel ? { modelSelection: sel } : input.effort ? { effort: input.effort } : {}),
    } as const;
    const d = await run(
      agentId
        ? agentSvc.delegateTask(agentId, request, caller)
        : agentSvc.delegateFromThread(Ids.ThreadId.make(ctx.threadId), request, caller),
    );
    return describeDelegated(
      ctx,
      input,
      d,
      choice.source,
      choice.source === "agent-default"
        ? [{ code: "model_fallthrough", message: fallthroughWarning(input.role, d.modelSelection) }]
        : isMultiSeatRole(input.role)
          ? [
              {
                code: "single_seat",
                message: `providerId and model pick one worker. Leave them out to start every ${input.role} seat.`,
              },
            ]
          : [],
    );
  };

  const delegateSeats = async (
    ctx: McpSessionContext,
    input: DelegateSeatsMcpInput,
  ): Promise<DelegateSeatsMcpResult> => {
    const choice = pickSeats(db, ctx, input);
    const { agentId, task } = taskFor(ctx, input);
    const { delegations, failures } = await run(
      agentSvc.delegateSeats(
        agentId
          ? { kind: "agent", agentId }
          : { kind: "thread", threadId: Ids.ThreadId.make(ctx.threadId) },
        {
          ...task,
          role: input.role,
          seats: choice.seats,
          ...(input.effort ? { effort: input.effort } : {}),
        },
        {
          callerProviderKind: readCallerProviderKind(db, ctx) ?? null,
          callerThreadId: Ids.ThreadId.make(ctx.threadId),
        },
      ),
    );
    const described = await Promise.all(
      delegations.map((d) => describeDelegated(ctx, input, d, choice.source)),
    );
    const warnings: ReadonlyArray<DelegationWarning> = [
      ...(choice.seats.length < 2
        ? [
            {
              code: "single_seat" as const,
              message: singleSeatWarning(input.role, choice.configured, described[0]?.model),
            },
          ]
        : []),
      ...failures.map(({ seat, message }) => ({
        code: "seat_failed" as const,
        message: `Seat "${seat}" did not start: ${message}`,
      })),
    ];
    return {
      multiSeat: true,
      role: input.role,
      delegations: described,
      links: described.map((d) => d.link),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  };

  return { delegateTask, delegateSeats };
};
