import { clearDispatch, readDispatch } from "./workerQueueStore.ts";
import { markStarted } from "./workerStarted.ts";
import type { makeWorkerStartup, StartupDeps } from "./workerStartup.ts";
import type { ProjectService } from "../ProjectService.ts";
import { readWorktreeStart, saveWorktreeStart } from "./workerWorktreeStore.ts";
import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Latch from "effect/Latch";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import type * as ThreadService from "../ThreadService.ts";
import { logRuntimeEvent } from "../runtimeLog.ts";
import { readThreadById } from "../threadStore.ts";
import { advanceLinkedIssue } from "./agentIssueTransitions.ts";
import {
  listQueuedDelegations,
  readDelegationByDelegationId,
  updateDelegationRow,
} from "./agentWorkStore.ts";
import type { WorkerSlots } from "./agentWorkerSlots.ts";
import { recoverIndexLock } from "./workerIndexLock.ts";

export const RESUME_PROMPT = [
  "Scuttle restarted while you worked, which stopped your last turn. Continue your task from where you left off.",
  "First check what you already did: the files in your workspace, your commits, and anything you pushed. Then finish the brief.",
  "If you were waiting for an answer from your parent, ask again.",
].join("\n");

export const makeWorkerResume = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threads: ThreadService.ThreadService["Service"];
  readonly slots: Pick<WorkerSlots, "admission" | "resetWait">;
  readonly projects: ProjectService["Service"];
  readonly startup: ReturnType<typeof makeWorkerStartup>;
  readonly worktrees: StartupDeps["worktrees"];
  readonly delegationLeftActive: (parentThreadId: ThreadId) => void;
}) => {
  const { db, eventBus, threads, slots, delegationLeftActive } = deps;
  const signal = Latch.makeUnsafe();

  const settle = (delegation: AgentDelegation, status: "failed" | "canceled", summary: string) => {
    db.transaction(() => {
      clearDispatch(db, delegation.id);
      updateDelegationRow(db, {
        ...delegation,
        status,
        resultSummary: summary,
        completedAt: new Date().toISOString(),
      });
      delegationLeftActive(delegation.parentThreadId);
    })();
    const ended = readDelegationByDelegationId(db, delegation.id);
    if (!ended) return;
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: ended });
    advanceLinkedIssue(db, eventBus, ended);
  };

  const resumeOne = Effect.fn("AgentService.resumeQueuedWorker")(function* (
    queued: AgentDelegation,
    fallback: boolean,
  ) {
    const thread = readThreadById(db, queued.childThreadId);
    if (!thread)
      return settle(queued, "canceled", "Its thread was deleted before it could resume.");
    if (readWorktreeStart(db, queued.id)?.kind === "preparing") {
      saveWorktreeStart(db, queued.id, null);
      return settle(
        queued,
        "failed",
        "Server restarted during worktree setup. Delegate this task again.",
      );
    }
    const dispatch = readDispatch(db, queued.id);
    db.transaction(() => {
      clearDispatch(db, queued.id, fallback);
      if (dispatch?.checkout) saveWorktreeStart(db, queued.id, { kind: "preparing" });
      updateDelegationRow(db, { ...queued, status: "running" });
    })();
    const running = readDelegationByDelegationId(db, queued.id);
    if (!running) return;
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: running });
    if (dispatch) markStarted(db, eventBus, running, dispatch.automated);
    if (dispatch?.checkout) {
      const { base, head, requireBase } = dispatch.checkout;
      const prepare = Effect.gen(function* () {
        const project = yield* deps.projects.get(thread.projectId);
        const plan = yield* deps.worktrees.planWorker({
          project,
          threadId: thread.id,
          titleHint: queued.title,
          baseBranch: base,
          requireBase,
          branch: head,
        });
        if (!plan || plan.branch !== thread.branch || plan.worktreePath !== thread.worktreePath)
          return yield* Effect.fail(
            new Error("The queued worker's planned checkout is no longer available."),
          );
        if (readDelegationByDelegationId(db, queued.id)?.status === "running")
          yield* deps.startup.start(running, plan, project, base, dispatch.turn);
      });
      return yield* prepare.pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (readDelegationByDelegationId(db, queued.id)?.status === "running") {
              saveWorktreeStart(db, queued.id, null);
              settle(running, "failed", error.message);
            }
          }),
        ),
      );
    }
    const sent = yield* threads
      .sendTurn(
        queued.childThreadId,
        dispatch?.turn ?? { prompt: RESUME_PROMPT },
        dispatch ? undefined : { origin: "system" },
      )
      .pipe(Effect.result);
    if (sent._tag === "Success") {
      logRuntimeEvent({
        event: "worker.resumed",
        threadId: queued.childThreadId,
        delegationId: queued.id,
      });
      return;
    }

    const latest = readDelegationByDelegationId(db, queued.id) ?? running;
    if (latest.status === "running")
      settle(latest, "failed", `Scuttle could not resume this worker: ${sent.failure.message}`);
  });

  /**
   * Readies the checkout of a worker a restart cut off. It stays queued meanwhile, so it can still
   * be canceled. Null once it no longer waits to resume.
   */
  const recoverCheckout = Effect.fn("AgentService.recoverCheckout")(function* (
    queued: AgentDelegation,
  ) {
    const thread = readThreadById(db, queued.childThreadId);
    if (!thread || readDispatch(db, queued.id)) return queued;
    yield* recoverIndexLock(db, thread);
    const latest = readDelegationByDelegationId(db, queued.id);
    return latest?.status === "queued" ? latest : null;
  });

  let positions = new Map<string, number>();
  const drainOnce = Effect.fn("AgentService.drainQueuedWorkers")(function* () {
    const next = new Map<string, number>();
    for (const queued of listQueuedDelegations(db)) {
      const latest = readDelegationByDelegationId(db, queued.id);
      if (latest?.status !== "queued" || !latest.queue) continue;
      const reason = slots.admission(latest.parentThreadId);
      if (!reason || reason === "fallback") {
        const ready = yield* recoverCheckout(latest);
        if (ready) yield* resumeOne(ready, reason === "fallback");
        continue;
      }
      const { position } = latest.queue;
      next.set(latest.id, position);
      if (latest.queue.reason !== reason || positions.get(latest.id) !== position) {
        if (latest.queue.reason !== reason)
          db.query("UPDATE agent_delegations SET queue_reason=? WHERE id=?").run(reason, latest.id);
        eventBus.publishSync({
          kind: "agent.delegation.upserted",
          delegation: { ...latest, queue: { position, reason } },
        });
      }
    }
    if (!next.size) slots.resetWait();
    positions = next;
  });

  const monitor = Effect.forever(
    Effect.gen(function* () {
      yield* signal.await.pipe(Effect.timeoutOption(3000));
      signal.closeUnsafe();
      yield* drainOnce().pipe(
        Effect.catchCause((cause) => Effect.logWarning("Queued workers did not resume.", cause)),
      );
    }),
  );
  return { monitor, drain: () => signal.openUnsafe() };
};
