/**
 * One optimistic write lane for a field (or a fixed set of fields) of a server entity.
 *
 * `truth` is the newest server value by version, fed by pushes and by acks alike. The optimistic
 * overlay is only `sent` and `queued`: an ack or a nack retires the overlay for its own request and
 * never rewrites `truth`, so a server push that lands mid-flight survives a failed write. An intent
 * made while a request is in flight waits in `queued` (the newest one wins) and goes out next.
 */
export interface Versioned<V> {
  readonly value: V;
  readonly version: string;
}

export type Queued<V> = { readonly kind: "none" } | { readonly kind: "some"; readonly value: V };

export type FieldWrite<V> =
  | { readonly kind: "synced"; readonly truth: Versioned<V>; readonly seq: number }
  | {
      readonly kind: "writing";
      readonly truth: Versioned<V>;
      readonly seq: number;
      readonly sent: V;
      readonly queued: Queued<V>;
    }
  | {
      readonly kind: "failed";
      readonly truth: Versioned<V>;
      readonly seq: number;
      readonly rejected: V;
      readonly error: string;
    };

export type FieldWriteEvent<V> =
  | { readonly kind: "intent"; readonly value: V }
  | { readonly kind: "push"; readonly truth: Versioned<V> }
  | { readonly kind: "ack"; readonly seq: number; readonly truth: Versioned<V> }
  | { readonly kind: "nack"; readonly seq: number; readonly error: string }
  | { readonly kind: "timeout"; readonly seq: number };

const NONE: Queued<never> = { kind: "none" };

export const fieldWriteSynced = <V>(truth: Versioned<V>): FieldWrite<V> => ({
  kind: "synced",
  truth,
  seq: 0,
});

/** What the UI shows: the newest pending intent, else the server truth. */
export const fieldWriteDisplay = <V>(state: FieldWrite<V>): V => {
  if (state.kind !== "writing") return state.truth.value;
  return state.queued.kind === "some" ? state.queued.value : state.sent;
};

/** The request the owner must send after a transition, if the transition issued one. */
export const fieldWriteRequest = <V>(
  previous: FieldWrite<V>,
  next: FieldWrite<V>,
): { readonly seq: number; readonly value: V } | null =>
  next.kind === "writing" && next.seq !== previous.seq ? { seq: next.seq, value: next.sent } : null;

const newer = <V>(current: Versioned<V>, incoming: Versioned<V>): Versioned<V> =>
  incoming.version >= current.version ? incoming : current;

const sendNext = <V>(
  truth: Versioned<V>,
  seq: number,
  queued: Queued<V>,
  otherwise: FieldWrite<V>,
): FieldWrite<V> =>
  queued.kind === "some"
    ? { kind: "writing", truth, seq: seq + 1, sent: queued.value, queued: NONE }
    : otherwise;

export const reduceFieldWrite = <V>(
  state: FieldWrite<V>,
  event: FieldWriteEvent<V>,
  equals: (a: V, b: V) => boolean = Object.is,
): FieldWrite<V> => {
  switch (event.kind) {
    case "intent":
      if (state.kind === "writing") {
        const queued: Queued<V> = equals(event.value, state.sent)
          ? NONE
          : { kind: "some", value: event.value };
        return { ...state, queued };
      }
      if (equals(event.value, state.truth.value)) {
        return state.kind === "synced"
          ? state
          : { kind: "synced", truth: state.truth, seq: state.seq };
      }
      return {
        kind: "writing",
        truth: state.truth,
        seq: state.seq + 1,
        sent: event.value,
        queued: NONE,
      };
    case "push": {
      const truth = newer(state.truth, event.truth);
      return truth === state.truth ? state : { ...state, truth };
    }
    case "ack": {
      const truth = newer(state.truth, event.truth);
      if (state.kind !== "writing" || event.seq !== state.seq) {
        return truth === state.truth ? state : { ...state, truth };
      }
      return sendNext(truth, state.seq, state.queued, { kind: "synced", truth, seq: state.seq });
    }
    case "nack":
    case "timeout": {
      if (state.kind !== "writing" || event.seq !== state.seq) return state;
      const error = event.kind === "nack" ? event.error : "timed out";
      return sendNext(state.truth, state.seq, state.queued, {
        kind: "failed",
        truth: state.truth,
        seq: state.seq,
        rejected: state.sent,
        error,
      });
    }
  }
};
