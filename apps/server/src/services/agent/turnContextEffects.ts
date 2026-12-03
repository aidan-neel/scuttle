import type { Database } from "bun:sqlite";
import type * as EventBus from "../EventBus.ts";
import { updateThreadContextHash } from "../threadStore.ts";
import { recordMemoryAccess } from "./agentMemoryStore.ts";
import {
  markDelegationsParentNotified,
  readDelegationByDelegationId,
  type SeenResult,
} from "./agentWorkStore.ts";
import { saveShownItems, type ShownItem } from "./turnContextItems.ts";

/** What a turn's context showed the model. It counts as delivered only once the turn completes. */
export interface PendingContextEffects {
  readonly contextHash?: string;
  readonly results: ReadonlyArray<SeenResult>;
  readonly memoryIds: ReadonlyArray<string>;
  readonly shownItems: ReadonlyArray<ShownItem>;
}

export const commitTurnContextEffects = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threadId: string;
  readonly sessionEpoch: number;
  readonly completedAt: string;
  readonly effects: PendingContextEffects;
}): void => {
  const { db, eventBus, threadId, sessionEpoch, completedAt, effects } = input;
  if (effects.contextHash !== undefined)
    updateThreadContextHash(db, threadId, effects.contextHash, sessionEpoch);
  recordMemoryAccess(db, effects.memoryIds, completedAt);
  saveShownItems(db, threadId, sessionEpoch, effects.shownItems);
  markDelegationsParentNotified(db, effects.results, completedAt);
  for (const { delegationId } of effects.results) {
    const delegation = readDelegationByDelegationId(db, delegationId);
    if (delegation) eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
  }
};
