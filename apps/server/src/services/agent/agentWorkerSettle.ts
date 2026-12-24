import type { Database } from "bun:sqlite";
import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import type * as ProjectService from "../ProjectService.ts";
import { readThreadById } from "../threadStore.ts";
import { extractPrFromText, settleChildDelegationOutcome } from "./agentBounceDispatcher.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { readDelegationByDelegationId, updateDelegationRow } from "./agentWorkStore.ts";
import {
  type CompletionEvidence,
  type CompletionProbe,
  type CompletionVerdict,
  expectsVerification,
  judgeCompletion,
} from "./completionCheck.ts";

const unknownEvidence = (branch: string, reason: string): CompletionEvidence => ({
  diff: { kind: "unknown", reason },
  pr: { kind: "lookup_failed", branch, reason },
});

interface Judgement {
  readonly verdict: CompletionVerdict;
  /** The PR the check found, which the worker's report may not link. */
  readonly prUrl: string | undefined;
}

export const makeWorkerSettle = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly probe: CompletionProbe;
  readonly leftActive: (parentThreadId: ThreadId) => void;
}) => {
  const { db, eventBus, projects, probe, leftActive } = deps;

  const gather = (delegation: AgentDelegation, claimedPrUrl: string | undefined) =>
    Effect.gen(function* () {
      const thread = readThreadById(db, delegation.childThreadId);
      if (!thread) return unknownEvidence("", "the worker's thread is gone");
      const project = yield* projects.get(thread.projectId).pipe(Effect.option);
      const baseBranch = project._tag === "Some" ? project.value.defaultBranch : thread.branch;
      return yield* probe({
        cwd: thread.cwd,
        branch: thread.branch,
        baseBranch,
        claimedPrUrl,
        knownPrUrl: delegation.prUrl,
      }).pipe(
        Effect.timeoutOption("15 minutes"),
        Effect.map((found) =>
          found._tag === "Some"
            ? found.value
            : unknownEvidence(thread.branch, "the check timed out"),
        ),
      );
    });

  const settleIfStillWaiting = (
    turn: ThreadTurn,
    delegation: AgentDelegation,
    judge: (latest: AgentDelegation) => Judgement,
  ) => {
    const latest = readDelegationByDelegationId(db, delegation.id);
    // A cancel, steer, or follow-up that landed during the check owns the worker now.
    if (latest?.status !== "running" || hasRunningTurnOnThread(db, delegation.childThreadId))
      return;
    const { verdict, prUrl } = judge(latest);
    // Settling reads the row again, so a PR found by its branch reaches the result and the issue.
    if (prUrl !== undefined) updateDelegationRow(db, { ...latest, prUrl });
    settleChildDelegationOutcome(db, eventBus, turn, latest, leftActive, verdict);
  };

  const verifyThenSettle = Effect.fn("AgentService.verifyWorker")(function* (
    turn: ThreadTurn,
    delegation: AgentDelegation,
    prUrl: string | undefined,
  ) {
    const evidence = yield* gather(delegation, prUrl);
    settleIfStillWaiting(turn, delegation, (latest) => ({
      verdict: judgeCompletion(latest, evidence),
      prUrl: evidence.pr.kind === "found" ? evidence.pr.snapshot.url : undefined,
    }));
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
                  verdict: {
                    kind: "needs_review",
                    reasons: ["Scuttle could not check its work."],
                  },
                  prUrl: undefined,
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
