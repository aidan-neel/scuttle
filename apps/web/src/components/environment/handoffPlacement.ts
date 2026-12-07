import type { EnvironmentHandoff, ThreadTurn } from "@scuttle/contracts";

export interface HandoffPlacement {
  /** Moves made before any turn still in the transcript. */
  readonly leading: ReadonlyArray<EnvironmentHandoff>;
  readonly afterTurn: ReadonlyMap<string, ReadonlyArray<EnvironmentHandoff>>;
}

/** Anchors each move after the turn it followed, or ahead of the transcript when that turn is gone. */
export const placeHandoffs = (
  handoffs: ReadonlyArray<EnvironmentHandoff> | undefined,
  turns: ReadonlyArray<Pick<ThreadTurn, "id">>,
): HandoffPlacement => {
  const turnIds = new Set<string>(turns.map((turn) => turn.id));
  const leading: EnvironmentHandoff[] = [];
  const afterTurn = new Map<string, EnvironmentHandoff[]>();
  const ordered = [...(handoffs ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const handoff of ordered) {
    const anchor = handoff.afterTurnId;
    if (anchor === null || !turnIds.has(anchor)) {
      leading.push(handoff);
      continue;
    }
    afterTurn.set(anchor, [...(afterTurn.get(anchor) ?? []), handoff]);
  }

  return { leading, afterTurn };
};
