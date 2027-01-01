import type { AgentDelegation, ModelSelection, MultiSeatRole } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as Result from "effect/Result";
import type {
  AgentDelegationCore,
  DelegationPlan,
  DelegationRequest,
} from "./agentDelegationCore.ts";
import type * as ProviderService from "../ProviderService.ts";
import { AgentServiceError } from "./errors.ts";

interface SeatFailure {
  readonly seat: string;
  readonly message: string;
}

export interface SeatDelegations {
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly failures: ReadonlyArray<SeatFailure>;
}

/** An undefined seat runs on the parent's own model. */
export type Seat = ModelSelection | undefined;

const planSeats = (
  request: DelegationRequest & { readonly role: MultiSeatRole },
  seats: ReadonlyArray<Seat>,
) => {
  const batchId = crypto.randomUUID();
  return seats.map((selection, index) => {
    const position = `${request.role} ${index + 1}/${seats.length}`;
    const label = selection ? `${position}: ${selection.model}` : position;
    const { headBranch, ...rest } = request;
    return {
      label,
      selection,
      request: {
        ...rest,
        title: `${request.title} (${label})`,
        batchId,
        ...(headBranch
          ? { headBranch: seats.length > 1 ? `${headBranch}-seat-${index + 1}` : headBranch }
          : {}),
        ...(selection ? { modelSelection: selection } : {}),
      } satisfies DelegationRequest,
    };
  });
};

const attempt = <A>(effect: Effect.Effect<A, AgentServiceError>) =>
  effect.pipe(
    Effect.catchDefect((defect) =>
      Effect.fail(new AgentServiceError({ reason: "rejected", detail: String(defect) })),
    ),
    Effect.result,
  );

export const makeSeatFanOut = (deps: {
  readonly core: AgentDelegationCore;
  readonly providers: Pick<ProviderService.ProviderService["Service"], "listSnapshots">;
}) => {
  const { core, providers } = deps;

  const unusableReason = Effect.fn("AgentService.seatUnusableReason")(function* (selection: Seat) {
    if (!selection) return null;
    const snapshot = (yield* providers.listSnapshots()).find((s) => s.id === selection.providerId);
    if (!snapshot) return `Provider "${selection.providerId}" was not found.`;
    return snapshot.enabled ? null : `Provider "${selection.providerId}" is disabled.`;
  });

  return Effect.fn("AgentService.delegateSeats")(function* (
    request: DelegationRequest & { readonly role: MultiSeatRole },
    seats: ReadonlyArray<Seat>,
  ) {
    const failures: SeatFailure[] = [];
    const plans: Array<{ readonly label: string; readonly plan: DelegationPlan }> = [];
    const seatPlans = planSeats(request, seats);
    for (const { label, selection, request: seatRequest } of seatPlans) {
      // A seat Antigravity's terms forbid rejects the call, even when the seat could not run.
      const plan = yield* core.resolve(seatRequest).pipe(
        Effect.mapError(
          (error) =>
            new AgentServiceError({
              reason: error.reason,
              detail: `Seat "${label}": ${error.message} No seat was started.`,
            }),
        ),
      );
      const unusable = yield* unusableReason(selection);
      if (unusable) failures.push({ seat: label, message: unusable });
      else plans.push({ label, plan });
    }

    // One issue tracks the whole round, whichever seat is created first.
    const tracking = core.trackRound(request);
    const tracked = plans.map(({ label, plan }) => ({
      label,
      plan: plan.linkedIssue ? plan : { ...plan, tracking },
    }));

    const keepSucceeded = <A>(
      results: ReadonlyArray<{
        readonly label: string;
        readonly outcome: Result.Result<A, AgentServiceError>;
      }>,
    ) =>
      results.flatMap(({ label, outcome }) => {
        if (outcome._tag === "Success") return [{ label, value: outcome.success }];
        failures.push({ seat: label, message: outcome.failure.message });
        return [];
      });

    // Every seat is active before any starts, so a quick seat can neither wake the parent nor
    // move the linked issue ahead of the others.
    const created = keepSucceeded(
      yield* core.withSlots(request.parentThreadId, tracked, (claims) =>
        Effect.forEach(
          claims,
          ({ item: { label, plan }, slot }) =>
            attempt(core.create(plan, slot)).pipe(Effect.map((outcome) => ({ label, outcome }))),
          { concurrency: 1 },
        ),
      ),
    );
    const started = keepSucceeded(
      yield* Effect.forEach(
        created,
        ({ label, value }) =>
          attempt(core.start(value)).pipe(Effect.map((outcome) => ({ label, outcome }))),
        { concurrency: "unbounded" },
      ),
    );
    const order = seatPlans.map(({ label }) => label);
    failures.sort((a, b) => order.indexOf(a.seat) - order.indexOf(b.seat));
    if (started.length === 0) {
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: `No ${request.role} seat could start. ${failures.map((f) => `${f.seat}: ${f.message}`).join(" ")}`,
      });
    }
    return {
      delegations: started.map(({ value }) => value),
      failures,
    } satisfies SeatDelegations;
  });
};
