import type { Database } from "bun:sqlite";
import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import type * as ProjectService from "../ProjectService.ts";
import { readThreadById } from "../threadStore.ts";
import { extractPrFromText, settleChildDelegationOutcome } from "./agentBounceDispatcher.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { continuesWithQueue } from "./workerDelivery.ts";
import { readDelegationByDelegationId, updateDelegationRow } from "./agentWorkStore.ts";
import {
  type CompletionEvidence,
  type CompletionProbe,
  type CompletionVerdict,
  expectsVerification,
  judgeCompletion,
} from "./completionCheck.ts";

const unknownEvidence = (reason: string): CompletionEvidence => ({
  diff: { kind: "unknown", reason },
  pr: { kind: "none" },
});

export const makeWorkerSettle = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly probe: CompletionProbe;
  readonly leftActive: (parentThreadId: ThreadId) => void;
}) => {
  const { db, eventBus, projects, probe, leftActive } = deps;

  const gather = (delegation: AgentDelegation, prUrl: string | undefined) =>
    Effect.gen(function* () {
      const thread = readThreadById(db, delegation.childThreadId);
      if (!thread) return unknownEvidence("the worker's thread is gone");
      const project = yield* projects.get(thread.projectId).pipe(Effect.option);
      const baseBranch = project._tag === "Some" ? project.value.defaultBranch : thread.branch;
      return yield* probe({ cwd: thread.cwd, baseBranch, prUrl }).pipe(
        Effect.timeoutOption("15 minutes"),
        Effect.map((found) =>
          found._tag === "Some" ? found.value : unknownEvidence("the check timed out"),
        ),
      );
    });

  const settleIfStillWaiting = (
    turn: ThreadTurn,
    delegation: AgentDelegation,
    verdictFor: (latest: AgentDelegation) => CompletionVerdict,
  ) => {
    const latest = readDelegationByDelegationId(db, delegation.id);
    // A cancel, steer, or follow-up that landed during the check owns the worker now.
    if (
      latest?.status !== "running" ||
      hasRunningTurnOnThread(db, delegation.childThreadId) ||
      continuesWithQueue(db, delegation.childThreadId)
    )
      return;
    settleChildDelegationOutcome(db, eventBus, turn, latest, leftActive, verdictFor(latest));
  };

  const verifyThenSettle = Effect.fn("AgentService.verifyWorker")(function* (
    turn: ThreadTurn,
    delegation: AgentDelegation,
    prUrl: string | undefined,
  ) {
    const evidence = yield* gather(delegation, prUrl);
    settleIfStillWaiting(turn, delegation, (latest) => judgeCompletion(latest, evidence));
  });

  return (turn: ThreadTurn, delegation: AgentDelegation): void => {
    const prUrl = extractPrFromText(turn.assistantMessage).url;
    if (turn.status !== "completed" || !expectsVerification(delegation, prUrl)) {
      settleChildDelegationOutcome(db, eventBus, turn, delegation, leftActive);
      return;
    }
    const current = readDelegationByDelegationId(db, delegation.id) ?? delegation;
    if (current.status === "waiting_parent") {
      const running: AgentDelegation = { ...current, status: "running" };
      updateDelegationRow(db, running);
      eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: running });
    }
    Effect.runFork(
      verifyThenSettle(turn, delegation, prUrl).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(
            `Worker ${delegation.key ?? delegation.id} was not verified.`,
            cause,
          ).pipe(
            Effect.andThen(
              Effect.sync(() =>
                settleIfStillWaiting(turn, delegation, () => ({
                  kind: "needs_review",
                  reasons: ["Scuttle could not check its work."],
                })),
              ),
            ),
          ),
        ),
      ),
    );
  };
};

export type SettleWorker = ReturnType<typeof makeWorkerSettle>;
