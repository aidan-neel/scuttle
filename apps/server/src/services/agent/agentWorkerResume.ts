import { readWorktreeStart, saveWorktreeStart } from "./workerWorktreeStore.ts";
import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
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

export const RESUME_PROMPT = [
  "Scuttle restarted while you worked, which stopped your last turn. Continue your task from where you left off.",
  "First check what you already did: the files in your workspace, your commits, and anything you pushed. Then finish the brief.",
  "If you were waiting for an answer from your parent, ask again.",
].join("\n");

export const makeWorkerResume = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threads: ThreadService.ThreadService["Service"];
  readonly slots: Pick<WorkerSlots, "requireFree">;
  readonly delegationLeftActive: (parentThreadId: ThreadId) => void;
}) => {
  const { db, eventBus, threads, slots, delegationLeftActive } = deps;
  let draining = false;
  let again = false;

  const settle = (delegation: AgentDelegation, status: "failed" | "canceled", summary: string) => {
    const ended: AgentDelegation = {
      ...delegation,
      status,
      resultSummary: summary,
      completedAt: new Date().toISOString(),
    };
    db.transaction(() => {
      updateDelegationRow(db, ended);
      delegationLeftActive(delegation.parentThreadId);
    })();
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: ended });
    advanceLinkedIssue(db, eventBus, ended);
  };

  const resumeOne = Effect.fn("AgentService.resumeQueuedWorker")(function* (
    queued: AgentDelegation,
  ) {
    if (!readThreadById(db, queued.childThreadId))
      return settle(queued, "canceled", "Its thread was deleted before it could resume.");
    if (readWorktreeStart(db, queued.id)?.kind === "preparing") {
      saveWorktreeStart(db, queued.id, null);
      return settle(
        queued,
        "failed",
        "Server restarted during worktree setup. Delegate this task again.",
      );
    }
    const running: AgentDelegation = { ...queued, status: "running" };
    updateDelegationRow(db, running);
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: running });
    const sent = yield* threads
      .sendTurn(queued.childThreadId, { prompt: RESUME_PROMPT }, { origin: "system" })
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

  const drainOnce = Effect.fn("AgentService.drainQueuedWorkers")(function* () {
    for (const queued of listQueuedDelegations(db)) {
      const free = yield* slots.requireFree().pipe(Effect.result);
      if (free._tag === "Failure") return;
      const latest = readDelegationByDelegationId(db, queued.id);
      if (latest?.status === "queued") yield* resumeOne(latest);
    }
  });

  const loop = Effect.gen(function* () {
    do {
      again = false;
      yield* drainOnce();
    } while (again);
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Queued workers did not resume.", cause)),
    Effect.ensuring(Effect.sync(() => (draining = false))),
  );

  // Deferred past the caller, because callers run it inside their own db transaction.
  const drain = (): void => {
    if (draining) {
      again = true;
      return;
    }
    draining = true;
    queueMicrotask(() => Effect.runFork(loop));
  };

  return { drain };
};
