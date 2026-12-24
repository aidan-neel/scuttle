import type { Database } from "bun:sqlite";
import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as EventBus from "../EventBus.ts";
import type * as ProjectService from "../ProjectService.ts";
import { markPrSeenByWatches } from "../prWatch/watchSeen.ts";
import { readThreadById } from "../threadStore.ts";
import { extractPrFromText, settleChildDelegationOutcome } from "./agentBounceDispatcher.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { continuesWithQueue } from "./workerDelivery.ts";
import { readDelegationByDelegationId, updateDelegationRow } from "./agentWorkStore.ts";
import { type ChecksWait, holdForChecks } from "./checksHold.ts";
import {
  type CompletionEvidence,
  type CompletionProbe,
  type CompletionVerdict,
  expectsVerification,
  judgeCompletion,
} from "./completionCheck.ts";
import { holdWorker, isHeldForTurn } from "./workerHold.ts";

const LOOK_TIMEOUT = "2 minutes";

const unknownEvidence = (branch: string, reason: string): CompletionEvidence => ({
  diff: { kind: "unknown", reason },
  pr: { kind: "lookup_failed", branch, reason },
});

export const makeWorkerSettle = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly probe: CompletionProbe;
  readonly checksWait: ChecksWait;
  readonly scope: Scope.Scope;
  readonly leftActive: (parentThreadId: ThreadId) => void;
}) => {
  const { db, eventBus, projects, probe, checksWait, scope, leftActive } = deps;
  const checkedTurns = new Set<ThreadTurn["id"]>();

  const lookAtWork = (delegation: AgentDelegation, claimedPrUrl: string | undefined) =>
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
        Effect.timeoutOption(LOOK_TIMEOUT),
        Effect.map((found) =>
          found._tag === "Some"
            ? found.value
            : unknownEvidence(thread.branch, "the check timed out"),
        ),
      );
    });

  // A held worker's row names its PR, so watches on that PR leave the outcome to the result.
  const saveFoundPr = (delegation: AgentDelegation, prUrl: string) => {
    const latest = readDelegationByDelegationId(db, delegation.id);
    if (latest?.status !== "running" || latest.prUrl === prUrl) return;
    const linked: AgentDelegation = { ...latest, prUrl };
    updateDelegationRow(db, linked);
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: linked });
  };

  const settleIfStillWaiting = (
    turn: ThreadTurn,
    delegation: AgentDelegation,
    judge: (latest: AgentDelegation) => CompletionVerdict,
  ): boolean => {
    const latest = readDelegationByDelegationId(db, delegation.id);
    // A cancel, steer, or follow-up that landed during the check owns the worker now.
    if (
      latest === null ||
      !isHeldForTurn(db, delegation.id, turn.id) ||
      hasRunningTurnOnThread(db, delegation.childThreadId) ||
      continuesWithQueue(db, delegation.childThreadId)
    )
      return false;
    settleChildDelegationOutcome(db, eventBus, turn, latest, leftActive, judge(latest));
    return true;
  };

  const verifyThenSettle = Effect.fn("AgentService.verifyWorker")(function* (
    turn: ThreadTurn,
    delegation: AgentDelegation,
    hold: { readonly claimedPrUrl: string | undefined; readonly resumed: boolean },
  ) {
    const look = lookAtWork(delegation, hold.claimedPrUrl).pipe(
      Effect.tap(({ pr }) =>
        Effect.sync(() => {
          if (pr.kind === "found") saveFoundPr(delegation, pr.snapshot.url);
        }),
      ),
    );
    const evidence = yield* holdForChecks({
      look,
      reportedAtMs: Date.parse(turn.completedAt ?? turn.startedAt),
      resumed: hold.resumed,
      isCurrent: () => isHeldForTurn(db, delegation.id, turn.id),
      wait: checksWait,
    });
    const settled = settleIfStillWaiting(turn, delegation, (latest) =>
      judgeCompletion(latest, evidence),
    );
    if (!settled || evidence.pr.kind !== "found") return;

    const { snapshot } = evidence.pr;
    markPrSeenByWatches(db, eventBus, delegation.parentThreadId, snapshot);
    // A worker that watches its own PR still wakes to fix a failed check or a conflict.
    if (snapshot.failedChecks === 0 && snapshot.mergeable !== "conflicting")
      markPrSeenByWatches(db, eventBus, delegation.childThreadId, snapshot);
  });

  return (turn: ThreadTurn, delegation: AgentDelegation): void => {
    const claimedPrUrl = extractPrFromText(turn.assistantMessage).url;
    if (turn.status !== "completed" || !expectsVerification(delegation, claimedPrUrl)) {
      settleChildDelegationOutcome(db, eventBus, turn, delegation, leftActive);
      return;
    }
    if (checkedTurns.has(turn.id)) return;
    const current = readDelegationByDelegationId(db, delegation.id) ?? delegation;
    if (current.status === "waiting_parent") {
      const running: AgentDelegation = { ...current, status: "running" };
      updateDelegationRow(db, running);
      eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: running });
    }
    const resumed = isHeldForTurn(db, delegation.id, turn.id);
    holdWorker(db, delegation.id, turn.id);
    if (claimedPrUrl !== undefined) saveFoundPr(delegation, claimedPrUrl);
    checkedTurns.add(turn.id);

    const verification = verifyThenSettle(turn, delegation, { claimedPrUrl, resumed }).pipe(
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
      Effect.ensuring(Effect.sync(() => checkedTurns.delete(turn.id))),
    );
    // The scope closes with the server, so a hold never polls past it. A restart starts it again.
    Effect.runFork(Effect.forkIn(verification, scope));
  };
};

export type SettleWorker = ReturnType<typeof makeWorkerSettle>;
