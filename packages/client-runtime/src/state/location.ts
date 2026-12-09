import type { Versioned } from "./fieldWrite.ts";

/**
 * Where a thread's work happens (a local checkout or a worktree). Switches run one at a time, the
 * newest requested switch waits for the one in flight, and nothing may be sent to the checkout
 * while it is changing. Server reports (acks and pushes) apply by version, newest wins.
 */
export type Location<L> =
  | { readonly kind: "settled"; readonly at: Versioned<L>; readonly seq: number }
  | {
      readonly kind: "switching";
      readonly from: Versioned<L>;
      readonly to: L;
      readonly seq: number;
      readonly next: L | null;
    }
  | {
      readonly kind: "failed";
      readonly at: Versioned<L>;
      readonly attempted: L;
      readonly seq: number;
      readonly error: string;
    };

export type LocationEvent<L> =
  | { readonly kind: "switch"; readonly to: L }
  | { readonly kind: "ack"; readonly seq: number; readonly at: Versioned<L> }
  | { readonly kind: "nack"; readonly seq: number; readonly error: string }
  | { readonly kind: "push"; readonly at: Versioned<L> };

export const locationSettled = <L>(at: Versioned<L>): Location<L> => ({
  kind: "settled",
  at,
  seq: 0,
});

const truthOf = <L>(state: Location<L>): Versioned<L> =>
  state.kind === "switching" ? state.from : state.at;

const newer = <L>(current: Versioned<L>, incoming: Versioned<L>): Versioned<L> =>
  incoming.version >= current.version ? incoming : current;

const withTruth = <L>(state: Location<L>, truth: Versioned<L>): Location<L> => {
  if (truth === truthOf(state)) return state;
  return state.kind === "switching" ? { ...state, from: truth } : { ...state, at: truth };
};

/** Where a send may go right now, or null while a switch is in flight. */
export const locationSendTarget = <L>(state: Location<L>): L | null =>
  state.kind === "switching" ? null : state.at.value;

export const locationRequest = <L>(
  previous: Location<L>,
  next: Location<L>,
): { readonly seq: number; readonly to: L } | null =>
  next.kind === "switching" && next.seq !== previous.seq ? { seq: next.seq, to: next.to } : null;

const switchOrSettle = <L>(
  at: Versioned<L>,
  seq: number,
  next: L | null,
  otherwise: Location<L>,
): Location<L> =>
  next === null || next === at.value
    ? otherwise
    : { kind: "switching", from: at, to: next, seq: seq + 1, next: null };

export const reduceLocation = <L>(state: Location<L>, event: LocationEvent<L>): Location<L> => {
  switch (event.kind) {
    case "switch":
      if (state.kind === "switching") {
        return { ...state, next: event.to === state.to ? null : event.to };
      }
      if (event.to === state.at.value) {
        return state.kind === "settled" ? state : { kind: "settled", at: state.at, seq: state.seq };
      }
      return { kind: "switching", from: state.at, to: event.to, seq: state.seq + 1, next: null };
    case "ack": {
      const truth = newer(truthOf(state), event.at);
      if (state.kind !== "switching" || event.seq !== state.seq) return withTruth(state, truth);
      return switchOrSettle(truth, state.seq, state.next, {
        kind: "settled",
        at: truth,
        seq: state.seq,
      });
    }
    case "nack":
      if (state.kind !== "switching" || event.seq !== state.seq) return state;
      return switchOrSettle(state.from, state.seq, state.next, {
        kind: "failed",
        at: state.from,
        attempted: state.to,
        seq: state.seq,
        error: event.error,
      });
    case "push":
      return withTruth(state, newer(truthOf(state), event.at));
  }
};
