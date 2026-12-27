import type { ThreadTurn } from "@scuttle/contracts";
import { useState } from "react";

type PlacedTurn = Pick<ThreadTurn, "id" | "startedAt">;

/**
 * The turns as handoffs place against them. A reply that streams in keeps the same list, so the
 * rows after each turn keep their props and skip the render.
 */
export function usePlacedTurns<T extends PlacedTurn>(turns: ReadonlyArray<T>): ReadonlyArray<T> {
  const [placed, setPlaced] = useState(turns);
  const same =
    placed.length === turns.length &&
    placed.every((turn, index) => {
      const next = turns[index];
      return next !== undefined && turn.id === next.id && turn.startedAt === next.startedAt;
    });
  if (!same) setPlaced(turns);

  return same ? placed : turns;
}
