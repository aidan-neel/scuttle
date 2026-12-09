import type { Versioned } from "./fieldWrite.ts";

/**
 * Optimistic removal of a server entity. The entity hides the moment removal starts and comes back
 * with its newest server value (by version) if the request fails. A server delete wins from every
 * state.
 */
export type Removal<V> =
  | { readonly kind: "present"; readonly entity: Versioned<V> }
  | { readonly kind: "removing"; readonly entity: Versioned<V>; readonly seq: number }
  | {
      readonly kind: "failed";
      readonly entity: Versioned<V>;
      readonly seq: number;
      readonly error: string;
    }
  | { readonly kind: "removed" };

export type RemovalEvent<V> =
  | { readonly kind: "remove" }
  | { readonly kind: "ack"; readonly seq: number }
  | { readonly kind: "nack"; readonly seq: number; readonly error: string }
  | { readonly kind: "push"; readonly entity: Versioned<V> }
  | { readonly kind: "serverDeleted" };

export const removalPresent = <V>(entity: Versioned<V>): Removal<V> => ({
  kind: "present",
  entity,
});

/** The entity as the UI shows it, or null while it is hidden or gone. */
export const removalVisible = <V>(state: Removal<V>): V | null =>
  state.kind === "present" || state.kind === "failed" ? state.entity.value : null;

const lastSeq = <V>(state: Removal<V>): number =>
  state.kind === "removing" || state.kind === "failed" ? state.seq : 0;

export const reduceRemoval = <V>(state: Removal<V>, event: RemovalEvent<V>): Removal<V> => {
  switch (event.kind) {
    case "remove":
      if (state.kind !== "present" && state.kind !== "failed") return state;
      return { kind: "removing", entity: state.entity, seq: lastSeq(state) + 1 };
    case "ack":
      return state.kind === "removing" && state.seq === event.seq ? { kind: "removed" } : state;
    case "nack":
      if (state.kind !== "removing" || state.seq !== event.seq) return state;
      return { kind: "failed", entity: state.entity, seq: state.seq, error: event.error };
    case "push":
      if (state.kind === "removed" || event.entity.version < state.entity.version) return state;
      return { ...state, entity: event.entity };
    case "serverDeleted":
      return state.kind === "removed" ? state : { kind: "removed" };
  }
};
