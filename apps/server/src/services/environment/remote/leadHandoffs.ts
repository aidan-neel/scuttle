import type { Database } from "bun:sqlite";
import { environmentLabel, type PassedOnLead, type ThreadStatus } from "@scuttle/contracts";
import { bindingVersion } from "../../../cloud/cloudFleetMaterialize.ts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { ThreadTurnBoundary } from "../../threadTurnBoundary.ts";
import { readThreadById } from "../../threadStore.ts";
import { failPendingMoveIfCurrent, writePendingMove } from "../pendingEnvironmentMoveStore.ts";
import type { CrewAdoption } from "./crewHandover.ts";
import { RemoteTransportError } from "./EnvironmentTransport.ts";
import type { LocalThreadHost } from "./localThreadHost.ts";
import { runMissed } from "./leadDuties.ts";
import {
  expireStagedHandoffs,
  forgetHandoff,
  type HandoffStep,
  type LeadHandoff,
  listDueHandoffs,
  postponeHandoff,
  readHandoff,
  saveHandoffStep,
} from "./leadHandoffStore.ts";
import { returnLead, setVersion } from "./leadTransfer.ts";
import type { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";
import { isRefusal, remoteMoveError, remoteThreadHost } from "./remoteThreadHost.ts";
import { unshelveQueue } from "./threadHost.ts";

export type HandoffOutcome =
  | { readonly kind: "done" }
  /** The other machine said no. The lead is active on the machine that had it before. */
  | { readonly kind: "refused"; readonly detail: string }
  /** The other machine didn't answer. The step is saved and tried again. */
  | { readonly kind: "waiting"; readonly detail: string };

/** That machine doesn't have the lead, so it can't have done anything for it. */
const GONE = 410;

type Step<P extends HandoffStep["phase"]> = Extract<HandoffStep, { phase: P }>;

export interface LeadHandoffDeps {
  readonly db: Database;
  readonly client: RemoteEnvironmentClient["Service"];
  readonly host: LocalThreadHost;
  readonly boundary: ThreadTurnBoundary;
  readonly welcomeCrew: (threadId: ThreadId, crew: CrewAdoption) => void;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => unknown;
}

/** Finishes the moves this machine drives, now or once the other machine answers again. */
export const makeLeadHandoffs = (deps: LeadHandoffDeps) => {
  const { db, host, boundary } = deps;

  const refused = (error: RemoteTransportError): HandoffOutcome => ({
    kind: "refused",
    detail: remoteMoveError(error).detail,
  });

  /** The target lost the saved lead before starting it, so the lead goes on here. */
  const reclaim = (handoff: LeadHandoff, step: Step<"completing">, reason: string) => {
    const { threadId, handoffId } = handoff;
    const pointer = readThreadById(db, threadId);
    const crew = db.transaction(() => {
      forgetHandoff(db, handoffId);
      if (pointer?.environment?.id !== handoff.environmentId) return null;

      const home = returnLead(db, { threadId, ...step });
      unshelveQueue(db, threadId);
      db.query("DELETE FROM thread_environment_handoffs WHERE id = ?").run(handoffId);

      return home;
    })();
    if (!crew) return;

    deps.updateThreadStatus(threadId, {
      kind: "error",
      message: `Couldn't finish the move to ${handoff.environmentName}, so work continues here. ${reason}`,
    });
    host.publishLead(threadId);
    deps.welcomeCrew(threadId, crew);
  };

  /** Points a release at the machine the lead went on to, as a newer owner than that one. */
  const followPassedOn = (
    { handoffId, threadId }: LeadHandoff,
    step: Step<"releasing" | "superseding">,
    lead: PassedOnLead,
  ) =>
    db.transaction(() => {
      const version = Math.max(bindingVersion(db, "threads", threadId), lead.bindingVersion + 1);
      if (!readThreadById(db, threadId)?.environment) setVersion(db, threadId, version);
      const next = {
        ...step,
        remoteThreadId: lead.threadId,
        release: { ...step.release, bindingVersion: version },
      };

      return { handoff: saveHandoffStep(db, handoffId, threadId, lead.environment, next), next };
    })();

  const settleRelease = Effect.fn("LeadHandoffs.settleRelease")(function* (
    handoff: LeadHandoff,
    step: Step<"releasing" | "superseding">,
  ): Effect.fn.Return<Result.Result<unknown, RemoteTransportError>> {
    const { handoffId, threadId, environmentId } = handoff;
    const release = remoteThreadHost(deps.client, environmentId).releaseThread;
    const result = yield* release(step.remoteThreadId, step.release).pipe(Effect.result);

    if (result._tag === "Failure") {
      if (!isRefusal(result.failure)) return result;
      yield* host.dropStaged(handoffId).pipe(Effect.ignore);
      forgetHandoff(db, handoffId);
      if (step.phase === "superseding" && result.failure.status === GONE)
        runMissed(db, threadId, step.resumed.schedules);
      return result;
    }
    if (result.success.kind === "passed-on") {
      const { handoff: onward, next } = followPassedOn(handoff, step, result.success);
      return yield* settleRelease(onward, next);
    }
    if (step.phase === "releasing") {
      const started = yield* host.start(handoffId, result.success).pipe(Effect.result);
      // The source already let go, so this machine keeps trying until the lead runs here.
      if (started._tag === "Failure")
        return Result.fail(
          new RemoteTransportError({ reason: "rejected", detail: started.failure.message }),
        );
    } else {
      const adopted = yield* host.takeLate(handoff, result.success, step.resumed);
      // The lead moved on. What this machine handed over waits until it is back here.
      if (!adopted && readThreadById(db, threadId))
        return Result.fail(
          new RemoteTransportError({ reason: "rejected", detail: "The agent isn't here now." }),
        );
    }
    forgetHandoff(db, handoffId);

    return result;
  });

  const settleStep = (handoff: LeadHandoff) => {
    const { handoffId, threadId, step } = handoff;
    const target = remoteThreadHost(deps.client, handoff.environmentId);
    switch (step.phase) {
      case "staging":
        return target.abortImport(threadId, { handoffId }).pipe(Effect.result);
      case "completing":
        return target
          .completeImport(threadId, { handoffId, queued: step.queued, duties: step.duties })
          .pipe(Effect.result);
      default:
        return settleRelease(handoff, step);
    }
  };

  /** Tries the saved step once. The caller holds the thread's turn boundary. */
  const settle = Effect.fn("LeadHandoffs.settle")(function* (
    handoff: LeadHandoff,
  ): Effect.fn.Return<HandoffOutcome> {
    const result = yield* settleStep(handoff);
    if (result._tag === "Success") {
      forgetHandoff(db, handoff.handoffId);
      return { kind: "done" };
    }

    const { failure } = result;
    if (!isRefusal(failure)) {
      postponeHandoff(db, handoff, failure.message);
      return { kind: "waiting", detail: remoteMoveError(failure).detail };
    }
    if (handoff.step.phase !== "completing") {
      forgetHandoff(db, handoff.handoffId);
      return refused(failure);
    }
    // A conflict means the target already runs a copy at least this new, so it keeps the lead.
    if (failure.status === 409) {
      forgetHandoff(db, handoff.handoffId);
      return { kind: "done" };
    }

    const outcome = refused(failure);
    reclaim(handoff, handoff.step, outcome.kind === "refused" ? outcome.detail : "");
    return outcome;
  });

  /** Nobody waits for this answer, so the thread shows why it stayed there and offers a retry. */
  const showRefusedReturn = ({ threadId }: LeadHandoff, detail: string) => {
    if (!readThreadById(db, threadId)?.environment) return;
    const queuedAt = new Date().toISOString();
    const requestId = writePendingMove(db, threadId, { to: null, queuedAt });
    const reason = `Could not move this thread to ${environmentLabel(null)}. ${detail}`;
    failPendingMoveIfCurrent(db, threadId, requestId, reason);
    host.publishLead(threadId);
  };

  const settleLater = Effect.fn("LeadHandoffs.settleLater")(function* (handoff: LeadHandoff) {
    const outcome = yield* settle(handoff);
    if (outcome.kind === "refused" && handoff.step.phase === "releasing")
      showRefusedReturn(handoff, outcome.detail);
  });

  /** Settles every step that is due, each behind its thread's own turns. */
  const settleDue = Effect.fn("LeadHandoffs.settleDue")(function* () {
    yield* Effect.forEach(
      listDueHandoffs(db),
      ({ handoffId, threadId }) =>
        boundary.runEffect(
          threadId,
          Effect.suspend(() => {
            const current = readHandoff(db, handoffId);
            return current ? settleLater(current) : Effect.void;
          }),
        ),
      { concurrency: 4, discard: true },
    );
  });

  expireStagedHandoffs(db);

  return { settle, settleDue };
};

export type LeadHandoffs = ReturnType<typeof makeLeadHandoffs>;
