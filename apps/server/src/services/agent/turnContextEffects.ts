import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import type * as EventBus from "../EventBus.ts";
import { markModelStackSeen, markThreadModelStackSeen } from "../modelStackChanges.ts";
import { readThreadContextHash, updateThreadContextHash } from "../threadStore.ts";
import { recordMemoryAccess } from "./agentMemoryStore.ts";
import {
  markDelegationsParentNotified,
  readDelegationByDelegationId,
  type SeenResult,
} from "./agentWorkStore.ts";
import { saveShownItems, type ShownItem } from "./turnContextItems.ts";

/**
 * What a turn's context showed the model. Most of it counts as delivered only once the turn
 * completes. `modelStackSeen` counts once the provider accepts the prompt, so the notice goes out
 * exactly once per change even when the turn is then stopped.
 */
export type ModelStackSeenEffect =
  | { readonly kind: "agent"; readonly agentId: string; readonly throughSeq: number }
  | { readonly kind: "thread"; readonly threadId: string; readonly throughSeq: number };

export interface PendingContextEffects {
  readonly contextHash?: string;
  readonly unconfirmedHash?: string;
  readonly freshContextHash?: string;
  readonly results: ReadonlyArray<SeenResult>;
  readonly memoryIds: ReadonlyArray<string>;
  readonly shownItems: ReadonlyArray<ShownItem>;
  readonly modelStackSeen?: ModelStackSeenEffect;
}

function notePromptReceipt(
  db: Database,
  threadId: string,
  epoch: number,
  effects: PendingContextEffects,
) {
  if (effects.unconfirmedHash === undefined) return;
  const current = readThreadContextHash(db, threadId);
  if (current !== "pending" && current !== "compacted")
    updateThreadContextHash(db, threadId, effects.unconfirmedHash, epoch);
}

// A transport receipt makes the prior hashes uncertain. Only model work consumes a stack notice.
export function trackPromptReceipt(
  db: Database,
  threadId: string,
  epoch: number,
  effects: PendingContextEffects | undefined,
  isCurrent: () => boolean,
) {
  let received = false;
  let accepted = false;
  const receive = () => {
    if (!effects || received || !isCurrent()) return;
    notePromptReceipt(db, threadId, epoch, effects);
    received = true;
  };
  const commit = () => {
    if (effects && !accepted) commitAcceptedPromptEffects(db, effects);
  };
  return {
    receive,
    commit,
    accept() {
      if (!effects || accepted || !isCurrent()) return;
      receive();
      commit();
      accepted = true;
    },
  };
}

export function noteCompaction(db: Database, threadId: string, epoch: number) {
  updateThreadContextHash(db, threadId, "compacted", epoch);
  db.query(
    "DELETE FROM thread_context_items WHERE thread_id=? AND EXISTS(SELECT 1 FROM threads WHERE id=? AND session_epoch=?)",
  ).run(threadId, threadId, epoch);
}

export const commitAcceptedPromptEffects = (db: Database, effects: PendingContextEffects): void => {
  const seen = effects.modelStackSeen;
  if (!seen) return;
  if (seen.kind === "agent") markModelStackSeen(db, seen.agentId, seen.throughSeq);
  else markThreadModelStackSeen(db, seen.threadId, seen.throughSeq);
};

export const persistTurnContextEffects = (input: {
  readonly db: Database;
  readonly threadId: string;
  readonly sessionEpoch: number;
  readonly completedAt: string;
  readonly compacted?: boolean | undefined;
  readonly effects: PendingContextEffects;
}): ReadonlyArray<AgentDelegation> => {
  const { db, threadId, sessionEpoch, completedAt, effects } = input;
  const hash =
    readThreadContextHash(db, threadId) === "pending"
      ? (effects.freshContextHash ?? effects.contextHash)
      : effects.contextHash;
  if (!input.compacted && hash !== undefined)
    updateThreadContextHash(db, threadId, hash, sessionEpoch);
  recordMemoryAccess(db, effects.memoryIds, completedAt);
  if (!input.compacted) saveShownItems(db, threadId, sessionEpoch, effects.shownItems);
  markDelegationsParentNotified(db, effects.results, completedAt);
  const updated: AgentDelegation[] = [];
  for (const { delegationId } of effects.results) {
    const delegation = readDelegationByDelegationId(db, delegationId);
    if (delegation) updated.push(delegation);
  }
  return updated;
};

export const commitTurnContextEffects = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threadId: string;
  readonly sessionEpoch: number;
  readonly completedAt: string;
  readonly effects: PendingContextEffects;
}): void => {
  const updated = input.db.transaction(() => persistTurnContextEffects(input))();
  for (const delegation of updated) {
    input.eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
  }
};
