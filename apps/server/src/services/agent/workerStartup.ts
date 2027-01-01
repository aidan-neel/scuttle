import type { Database } from "bun:sqlite";
import type { AgentDelegation, Project, SendTurnInput } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import type { EventBus } from "../EventBus.ts";
import type { ThreadService } from "../ThreadService.ts";
import type { WorktreePlan } from "../worktree/worktreeInputs.ts";
import type { WorktreeService } from "../WorktreeService.ts";
import { findCrewmate } from "./agentCrew.ts";
import { advanceLinkedIssue } from "./agentIssueTransitions.ts";
import { readDelegationByDelegationId, updateDelegationRow } from "./agentWorkStore.ts";
import { worktreeWarnings } from "./delegationBriefPaths.ts";
import { saveWorktreeStart } from "./workerWorktreeStore.ts";

export interface StartupDeps {
  readonly scope: Scope.Scope;
  readonly worktrees: WorktreeService["Service"];
}

export const makeWorkerStartup = (
  deps: StartupDeps & {
    readonly db: Database;
    readonly threads: ThreadService["Service"];
    readonly eventBus: EventBus["Service"];
    readonly delegationLeftActive: (id: ThreadId) => void;
  },
) => {
  const { db, eventBus, worktrees, threads } = deps;
  const pending = new Map<ThreadId, Fiber.Fiber<void>>();
  const waitForWorker = Effect.fn("AgentService.waitForWorker")(function* (
    caller: ThreadId,
    target: string,
    options?: { readonly allowProjectMismatch?: boolean },
  ) {
    const peer =
      target.trim().toLowerCase() === "self" ? null : findCrewmate(db, caller, target, options);
    if (peer?.kind === "missing") return;
    const fiber = pending.get(peer?.delegation.childThreadId ?? caller);
    if (fiber) yield* Fiber.await(fiber);
  });
  const cancel = Effect.fn("AgentService.cancelStartup")(function* (id: ThreadId) {
    const fiber = pending.get(id);
    if (fiber) yield* Fiber.interrupt(fiber);
  });
  const start = Effect.fn("AgentService.prepareWorker")(function* (
    delegation: AgentDelegation,
    plan: WorktreePlan,
    project: Project,
    base: string,
    turn: SendTurnInput,
  ) {
    const { id, childThreadId, parentThreadId } = delegation;
    const active = () => readDelegationByDelegationId(db, id)?.status === "running";
    const release = worktrees.release(project.path, plan.worktreePath, childThreadId, {
      discardChanges: true,
    });
    const setup = Effect.gen(function* () {
      yield* plan.checkout;
      const warnings = yield* worktreeWarnings(
        db,
        worktrees,
        parentThreadId,
        childThreadId,
        delegation.brief,
        base,
      );
      if (!active()) return yield* release;
      saveWorktreeStart(db, id, { kind: "ready", warnings });
      const failed = warnings.find((w) => w.code === "setup_failed");
      if (failed) return yield* Effect.fail(new Error(failed.message));
      yield* threads.sendTurn(childThreadId, turn);
      const current = readDelegationByDelegationId(db, id);
      if (current?.status === "running") {
        eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: current });
      }
    }).pipe(
      Effect.onInterrupt(() => release),
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          if (Cause.hasInterruptsOnly(cause)) return;
          if (!active()) return yield* release;
          const error = Cause.squash(cause);
          const failed: AgentDelegation = {
            ...delegation,
            status: "failed",
            starting: false,
            completedAt: new Date().toISOString(),
            resultSummary:
              "Worker startup failed: " + (error instanceof Error ? error.message : String(error)),
          };
          updateDelegationRow(db, failed);
          eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: failed });
          advanceLinkedIssue(db, eventBus, failed);
          deps.delegationLeftActive(parentThreadId);
        }),
      ),
      Effect.ensuring(Effect.sync(() => pending.delete(childThreadId))),
    );
    const fiber = yield* Effect.forkIn(setup, deps.scope);
    pending.set(childThreadId, fiber);
  });
  return { start, cancel, waitForWorker };
};
