/**
 * A cached, stale-while-revalidate resource. `seq` numbers every request the machine issues, so a
 * response is applied only while its request is the one in flight; data, once loaded, survives
 * errors and invalidations until `evict`. `set` replaces the value with a full server snapshot and
 * retires any request in flight; `patch` applies a push delta and, mid-flight, marks the request
 * dirty because its response may predate the push.
 */
export type Resource<V> =
  | { readonly kind: "idle"; readonly seq: number }
  | { readonly kind: "loading"; readonly seq: number; readonly dirty: boolean }
  | { readonly kind: "failed"; readonly seq: number; readonly error: string }
  | {
      readonly kind: "ready";
      readonly seq: number;
      readonly value: V;
      readonly stale: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: "revalidating";
      readonly seq: number;
      readonly value: V;
      readonly dirty: boolean;
      readonly error: string | null;
    };

export type ResourceEvent<V> =
  | { readonly kind: "request" }
  | { readonly kind: "resolved"; readonly seq: number; readonly value: V }
  | { readonly kind: "rejected"; readonly seq: number; readonly error: string }
  | { readonly kind: "set"; readonly value: V }
  | { readonly kind: "patch"; readonly value: V }
  | { readonly kind: "invalidate" }
  | { readonly kind: "evict" };

export const idleResource: Resource<never> = { kind: "idle", seq: 0 };

export const isResourceInFlight = <V>(
  state: Resource<V>,
): state is Extract<Resource<V>, { readonly kind: "loading" | "revalidating" }> =>
  state.kind === "loading" || state.kind === "revalidating";

export const resourceValue = <V>(state: Resource<V>): V | undefined =>
  state.kind === "ready" || state.kind === "revalidating" ? state.value : undefined;

export const resourceError = <V>(state: Resource<V>): string | null =>
  state.kind === "failed"
    ? state.error
    : state.kind === "idle" || state.kind === "loading"
      ? null
      : state.error;

/** True when moving from `previous` to `next` issued a request the owner has to start. */
export const resourceRequestStarted = <V>(previous: Resource<V>, next: Resource<V>): boolean =>
  isResourceInFlight(next) && next.seq !== previous.seq;

const settle = <V>(
  state: Extract<Resource<V>, { readonly kind: "loading" | "revalidating" }>,
  value: V,
): Resource<V> =>
  state.dirty
    ? {
        kind: "revalidating",
        seq: state.seq + 1,
        value: state.kind === "revalidating" ? state.value : value,
        dirty: false,
        error: null,
      }
    : { kind: "ready", seq: state.seq, value, stale: false, error: null };

export const reduceResource = <V>(state: Resource<V>, event: ResourceEvent<V>): Resource<V> => {
  switch (event.kind) {
    case "request": {
      const seq = state.seq + 1;
      if (state.kind === "idle" || state.kind === "failed")
        return { kind: "loading", seq, dirty: false };
      if (state.kind === "ready") {
        return { kind: "revalidating", seq, value: state.value, dirty: false, error: state.error };
      }
      return state;
    }
    case "resolved":
      if (!isResourceInFlight(state) || event.seq !== state.seq) return state;
      return settle(state, event.value);
    case "rejected":
      if (!isResourceInFlight(state) || event.seq !== state.seq) return state;
      if (state.kind === "loading") return { kind: "failed", seq: state.seq, error: event.error };
      return { kind: "ready", seq: state.seq, value: state.value, stale: true, error: event.error };
    case "set":
      return { kind: "ready", seq: state.seq, value: event.value, stale: false, error: null };
    case "patch":
      if (state.kind === "ready") return { ...state, value: event.value };
      if (state.kind === "revalidating") return { ...state, value: event.value, dirty: true };
      return state.kind === "loading" ? { ...state, dirty: true } : state;
    case "invalidate":
      if (state.kind === "ready") return state.stale ? state : { ...state, stale: true };
      if (isResourceInFlight(state)) return state.dirty ? state : { ...state, dirty: true };
      return state;
    case "evict":
      return state.kind === "idle" ? state : { kind: "idle", seq: state.seq };
  }
};
