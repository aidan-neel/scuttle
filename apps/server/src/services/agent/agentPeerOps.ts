import type { Database } from "bun:sqlite";
import type { AgentDelegation, ProviderKind } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { checkDelegationControl } from "../antigravityOrchestration.ts";
import type * as EventBus from "../EventBus.ts";
import type * as ThreadService from "../ThreadService.ts";
import { readThreadById } from "../threadStore.ts";
import { crewMemberLabel, findCrewmate } from "./agentCrew.ts";
import { isReopenable, reopenDelegationRow } from "./agentDelegationFollowUp.ts";
import { updateDelegationRow } from "./agentWorkStore.ts";
import type { WorkerSlots } from "./agentWorkerSlots.ts";
import { AgentServiceError } from "./errors.ts";
import { isHeld } from "./workerHold.ts";

export interface PeerMessageDelivery {
  readonly delivery: "queued" | "started";
  readonly delegation: AgentDelegation;
}

const rejected = (detail: string) => new AgentServiceError({ reason: "rejected", detail });

export const makeAgentPeerOps = (deps: {
  readonly waitForWorker: (caller: ThreadId, target: string) => Effect.Effect<void>;
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threads: Pick<ThreadService.ThreadService["Service"], "dispatchTurn">;
  readonly slots: Pick<WorkerSlots, "requireFree">;
}) => {
  const { db, eventBus, threads, slots } = deps;

  const messagePeer = Effect.fn("AgentService.messagePeer")(function* (
    callerThreadId: ThreadId,
    target: string,
    message: string,
    callerProviderKind?: ProviderKind,
  ) {
    yield* deps.waitForWorker(callerThreadId, target);
    const crewmate = findCrewmate(db, callerThreadId, target);
    if (crewmate.kind === "missing")
      return yield* new AgentServiceError({ reason: "not-found", detail: crewmate.detail });
    const { delegation } = crewmate;
    const name = delegation.key ?? delegation.id;
    if (delegation.childThreadId === callerThreadId)
      return yield* rejected(`${name} is this thread. Message a different worker.`);
    const agyBlocked = checkDelegationControl(
      db,
      delegation,
      "messaging a peer worker",
      callerProviderKind,
    );
    if (agyBlocked !== null) return yield* rejected(agyBlocked);
    if (delegation.status === "queued")
      return yield* rejected("Worker is queued. Message it once it starts.");
    if (delegation.status === "canceled")
      return yield* rejected(`Worker ${name} was canceled, so it cannot receive messages.`);
    const child = readThreadById(db, delegation.childThreadId);
    if (!child) return yield* rejected(`Worker ${name}'s thread no longer exists.`);

    if (isReopenable(delegation) || isHeld(db, delegation.id)) yield* slots.requireFree();
    const reopened = isReopenable(delegation) ? reopenDelegationRow(db, delegation) : delegation;
    if (reopened !== delegation)
      eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: reopened });
    const outcome = yield* threads
      .dispatchTurn(
        delegation.childThreadId,
        {
          prompt: `[Peer message from ${crewMemberLabel(db, callerThreadId)}]:\n${message}`,
          mode: "queue",
          // The message runs on the model that passed the Antigravity check, even if it waits.
          modelSelection: child.modelSelection,
        },
        { origin: "agent" },
      )
      .pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (reopened === delegation) return;
            updateDelegationRow(db, delegation);
            eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
          }),
        ),
        Effect.mapError((error) => rejected(error.message)),
      );
    return {
      delivery: outcome.kind === "queued" ? "queued" : "started",
      delegation: reopened,
    } satisfies PeerMessageDelivery;
  });

  return { messagePeer };
};
