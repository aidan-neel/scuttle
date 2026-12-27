import type { Database } from "bun:sqlite";
import type { AgentDelegation, ProviderKind } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { checkDelegationControl } from "../antigravityOrchestration.ts";
import { readThreadById } from "../threadStore.ts";
import { crewMemberLabel, findCrewmate } from "./agentCrew.ts";
import { AgentServiceError } from "./errors.ts";
import type { DeliverToWorker } from "./workerDelivery.ts";

export interface PeerMessageDelivery {
  readonly delivery: "queued" | "started";
  readonly delegation: AgentDelegation;
}

const rejected = (detail: string) => new AgentServiceError({ reason: "rejected", detail });

export const makeAgentPeerOps = (deps: {
  readonly waitForWorker: (caller: ThreadId, target: string) => Effect.Effect<void>;
  readonly db: Database;
  readonly deliver: DeliverToWorker;
}) => {
  const { db } = deps;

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
    if (!readThreadById(db, delegation.childThreadId))
      return yield* rejected(`Worker ${name}'s thread no longer exists.`);

    const sent = yield* deps.deliver(
      delegation,
      `[Peer message from ${crewMemberLabel(db, callerThreadId)}]:\n${message}`,
    );
    return {
      delivery: sent.delivery,
      delegation: sent.delegation,
    } satisfies PeerMessageDelivery;
  });

  return { messagePeer };
};
