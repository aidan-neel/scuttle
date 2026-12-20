import type { ThreadTurn } from "@scuttle/contracts";
import { useEffect, useState } from "react";

export const WORK_REVEAL_DELAY_MS = 500;

export type WorkReveal = "instant" | "hidden" | "fade";

export const revealDelayLeft = (startedAt: string, nowMs: number): number => {
  const age = nowMs - Date.parse(startedAt);
  if (!Number.isFinite(age)) return 0;
  return Math.min(WORK_REVEAL_DELAY_MS, Math.max(0, WORK_REVEAL_DELAY_MS - age));
};

/**
 * A turn that was already older than the delay when it mounted shows at once. A fresh one stays
 * hidden for the delay, then fades in unless its reply started first. Work that later runs while
 * the reply pauses still brings the row in.
 */
export const decideWorkReveal = (input: {
  readonly fresh: boolean;
  readonly due: boolean;
  readonly running: boolean;
  readonly replied: boolean;
  readonly stepRunning: boolean;
}): WorkReveal => {
  if (!input.fresh) return "instant";
  if (!input.running) return "fade";
  return input.due && (!input.replied || input.stepRunning) ? "fade" : "hidden";
};

const hasRunningStep = (turn: ThreadTurn) =>
  turn.activities.some((activity) => activity.kind !== "thinking" && activity.status === "running");

export function useWorkReveal(turn: ThreadTurn, waiting: boolean, paced: boolean): WorkReveal {
  const [fresh] = useState(
    () => turn.status === "running" && revealDelayLeft(turn.startedAt, Date.now()) > 0,
  );
  const [due, setDue] = useState(!fresh);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (due) return;
    const timer = setTimeout(() => setDue(true), revealDelayLeft(turn.startedAt, Date.now()));
    return () => clearTimeout(timer);
  }, [due, turn.startedAt]);

  const reveal = decideWorkReveal({
    fresh: fresh && !waiting,
    due,
    running: turn.status === "running",
    replied: paced && turn.assistantMessage.trim().length > 0,
    stepRunning: hasRunningStep(turn),
  });
  if (reveal !== "hidden" && !shown) setShown(true);

  return shown && reveal === "hidden" ? "fade" : reveal;
}
