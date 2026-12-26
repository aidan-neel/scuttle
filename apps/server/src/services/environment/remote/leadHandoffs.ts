import type { Database } from "bun:sqlite";
import type { EnvironmentBinding, ThreadStatus } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { ThreadTurnBoundary } from "../../threadTurnBoundary.ts";
import { readThreadById } from "../../threadStore.ts";
import type { CrewAdoption } from "./crewHandover.ts";
import { RemoteTransportError } from "./EnvironmentTransport.ts";
import type { LocalThreadHost } from "./localThreadHost.ts";
import {
  expireStagedHandoffs,
  forgetHandoff,
  type HandoffStep,
  type LeadHandoff,
  listDueHandoffs,
  postponeHandoff,
  readHandoff,
} from "./leadHandoffStore.ts";
import { returnLead } from "./leadTransfer.ts";
import type { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";
import { isRefusal, remoteMoveError, remoteThreadHost } from "./remoteThreadHost.ts";
import { restoreHandoffQueue } from "./threadHost.ts";

export type HandoffOutcome =
  | { readonly kind: "done" }
  /** The other machine said no. The lead is active on the machine that had it before. */
  | { readonly kind: "refused"; readonly detail: string }
  /** The other machine didn't answer. The step is saved and tried again. */
  | { readonly kind: "waiting"; readonly detail: string };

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
      restoreHandoffQueue(db, threadId, step.queued);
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

  const settleRelease = Effect.fn("LeadHandoffs.settleRelease")(function* (
    handoff: LeadHandoff,
    step: Step<"releasing" | "superseding">,
  ) {
    const { handoffId, threadId, environmentId } = handoff;
    const release = remoteThreadHost(deps.client, environmentId).releaseThread;
    const result = yield* release(step.remoteThreadId, step.release).pipe(Effect.result);

    if (result._tag === "Failure") {
      if (!isRefusal(result.failure)) return result;
      yield* host.abortImport(threadId, { handoffId }).pipe(Effect.ignore);
      forgetHandoff(db, handoffId);
      return result;
    }
    if (step.phase === "releasing") {
      const started = yield* host.start(handoffId, result.success).pipe(Effect.result);
      // The source already let go, so this machine keeps trying until the lead runs here.
      if (started._tag === "Failure")
        return Result.fail(
          new RemoteTransportError({ reason: "rejected", detail: started.failure.message }),
        );
    } else {
      yield* adoptLate(handoff, result.success);
    }
    forgetHandoff(db, handoffId);

    return result;
  });

  /** The lead is already back here. Its workers there and unsent messages follow. */
  const adoptLate = (
    { handoffId, threadId, environmentId, environmentName }: LeadHandoff,
    handed: Parameters<LocalThreadHost["takeLate"]>[2],
  ) =>
    Effect.sync(() => {
      const environment: EnvironmentBinding = { id: environmentId, name: environmentName };
      host.takeLate(threadId, handoffId, handed, environment);
    });

  const settleStep = (handoff: LeadHandoff) => {
    const { handoffId, threadId, step } = handoff;
    const target = remoteThreadHost(deps.client, handoff.environmentId);
    switch (step.phase) {
      case "staging":
        return target.abortImport(threadId, { handoffId }).pipe(Effect.result);
      case "completing":
        return target
          .completeImport(threadId, { handoffId, queued: step.queued })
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

  /** Settles every step that is due, each behind its thread's own turns. */
  const settleDue = Effect.fn("LeadHandoffs.settleDue")(function* () {
    yield* Effect.forEach(
      listDueHandoffs(db),
      ({ handoffId, threadId }) =>
        boundary.runEffect(
          threadId,
          Effect.suspend(() => {
            const current = readHandoff(db, handoffId);
            return current ? settle(current) : Effect.void;
          }),
        ),
      { concurrency: 4, discard: true },
    );
  });

  expireStagedHandoffs(db);

  return { settle, settleDue };
};

export type LeadHandoffs = ReturnType<typeof makeLeadHandoffs>;
