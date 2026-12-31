import {
  idleResource,
  isResourceInFlight,
  reduceResource,
  type Resource,
  type ResourceEvent,
  resourceRequestStarted,
  resourceValue,
} from "@scuttle/client-runtime";
import { useEffect, useSyncExternalStore } from "react";

export interface ResourceCache<V> {
  readonly get: (key: string) => Resource<V>;
  /** Every entry, as an immutable snapshot that is replaced on each change. */
  readonly entries: () => ReadonlyMap<string, Resource<V>>;
  readonly subscribe: (listener: () => void) => () => void;
  /** Starts a fetch unless one is already in flight; the cached value stays on show meanwhile. */
  readonly refresh: (key: string) => void;
  /** Starts a fetch only when no fresh value was loaded within `maxAgeMs`. */
  readonly refreshIfStale: (key: string, maxAgeMs: number) => void;
  /** Refreshes, then resolves with the value. Rejects only when there is no value at all. */
  readonly ensure: (key: string) => Promise<V>;
  /** Applies a push delta to a loaded value. */
  readonly patch: (key: string, update: (value: V) => V) => void;
  /** Marks the value stale; a fetch in flight is followed by one more. */
  readonly invalidate: (key: string) => void;
  /** Drops cached data and resets the entry to idle. */
  readonly evict: (key: string) => void;
}

interface Waiter<V> {
  readonly resolve: (value: V) => void;
  readonly reject: (error: Error) => void;
}

/**
 * A keyed stale-while-revalidate store over the `Resource` machine. Entries outlive the components
 * that read them, so a menu reopened on another thread shows its last data at once and refreshes in
 * the background; errors never drop a cached value.
 */
export function createResourceCache<V>(options: {
  readonly fetch: (key: string) => Promise<V>;
  readonly describeError: (error: unknown) => string;
  readonly maxEntries?: number;
}): ResourceCache<V> {
  const maxEntries = options.maxEntries ?? 64;
  const entries = new Map<string, Resource<V>>();
  const loadedAt = new Map<string, number>();
  const waiters = new Map<string, Waiter<V>[]>();
  const listeners = new Set<() => void>();
  let snapshot: ReadonlyMap<string, Resource<V>> | null = null;

  const get = (key: string): Resource<V> => entries.get(key) ?? idleResource;

  const trim = () => {
    for (const [key, entry] of entries) {
      if (entries.size <= maxEntries) return;
      if (!isResourceInFlight(entry) && !waiters.has(key)) {
        entries.delete(key);
        loadedAt.delete(key);
      }
    }
  };

  const settleWaiters = (key: string, state: Resource<V>) => {
    const pending = waiters.get(key);
    if (pending === undefined || isResourceInFlight(state)) return;
    waiters.delete(key);
    const value = resourceValue(state);
    for (const waiter of pending) {
      if (value !== undefined) waiter.resolve(value);
      else waiter.reject(new Error(state.kind === "failed" ? state.error : "No data."));
    }
  };

  const dispatch = (key: string, event: ResourceEvent<V>) => {
    const previous = get(key);
    const next = reduceResource(previous, event);
    if (next === previous) return;
    entries.delete(key);
    entries.set(key, next);
    if (event.kind === "resolved" || event.kind === "set") {
      if (next.kind === "ready" && !next.stale) loadedAt.set(key, Date.now());
      else loadedAt.delete(key);
    } else if (event.kind === "invalidate" || event.kind === "evict") {
      loadedAt.delete(key);
    }
    if (resourceRequestStarted(previous, next)) run(key, next.seq);
    settleWaiters(key, next);
    trim();
    snapshot = null;
    for (const listener of listeners) listener();
  };

  const run = (key: string, seq: number) => {
    void new Promise<V>((resolve) => resolve(options.fetch(key))).then(
      (value) => dispatch(key, { kind: "resolved", seq, value }),
      (error: unknown) =>
        dispatch(key, { kind: "rejected", seq, error: options.describeError(error) }),
    );
  };

  const refresh = (key: string) => dispatch(key, { kind: "request" });

  const refreshIfStale = (key: string, maxAgeMs: number) => {
    const entry = get(key);
    if (isResourceInFlight(entry)) return;
    const timestamp = loadedAt.get(key);
    if (
      entry.kind === "ready" &&
      !entry.stale &&
      timestamp !== undefined &&
      Date.now() - timestamp < maxAgeMs
    ) {
      return;
    }
    refresh(key);
  };

  return {
    get,
    entries: () => {
      snapshot ??= new Map(entries);
      return snapshot;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    refreshIfStale,
    ensure: (key) => {
      refresh(key);
      return new Promise<V>((resolve, reject) => {
        waiters.set(key, [...(waiters.get(key) ?? []), { resolve, reject }]);
        settleWaiters(key, get(key));
      });
    },
    patch: (key, update) => {
      const value = resourceValue(get(key));
      if (value !== undefined) dispatch(key, { kind: "patch", value: update(value) });
    },
    invalidate: (key) => dispatch(key, { kind: "invalidate" }),
    evict: (key) => dispatch(key, { kind: "evict" }),
  };
}

/** Refetches an entry something has already read. A fetch in flight is followed by one more. */
export const refetchLoaded = <V>(cache: ResourceCache<V>, key: string): void => {
  const entry = cache.get(key);
  if (entry.kind === "idle") return;
  if (isResourceInFlight(entry)) cache.invalidate(key);
  else cache.refresh(key);
};

export function pollWhileVisible(
  refresh: () => void,
  interval: number,
  resume: () => void,
  page:
    | Pick<Document, "hidden" | "addEventListener" | "removeEventListener">
    | undefined = typeof document === "undefined" ? undefined : document,
) {
  let timer: ReturnType<typeof setInterval> | undefined;
  const start = () => {
    if (!page?.hidden) timer = setInterval(refresh, interval);
  };
  const changed = () => {
    clearInterval(timer);
    if (!page?.hidden) resume();
    start();
  };
  start();
  page?.addEventListener("visibilitychange", changed);
  return () => {
    clearInterval(timer);
    page?.removeEventListener("visibilitychange", changed);
  };
}

/**
 * Reads one cache entry. While `enabled`, revalidates it whenever `key` changes or the component
 * mounts, and every `refreshMs`. A null key reads nothing and fetches nothing.
 */
export function useResource<V>(
  cache: ResourceCache<V>,
  key: string | null,
  policy: {
    readonly enabled?: boolean;
    readonly refreshMs?: number;
    readonly staleMs?: number;
  } = {},
): Resource<V> {
  const { enabled = true, refreshMs, staleMs } = policy;
  const read = () => (key === null ? idleResource : cache.get(key));
  const state = useSyncExternalStore(cache.subscribe, read, read);

  useEffect(() => {
    if (key === null || !enabled) return;
    if (state.kind === "idle") cache.refresh(key);
  }, [cache, key, enabled, state.kind]);

  useEffect(() => {
    if (key === null || !enabled) return;
    if (staleMs !== undefined) cache.refreshIfStale(key, staleMs);
    else cache.refresh(key);
    if (refreshMs === undefined) return;
    return pollWhileVisible(
      () => cache.refresh(key),
      refreshMs,
      () => cache.refreshIfStale(key, refreshMs),
    );
  }, [cache, key, enabled, refreshMs, staleMs]);

  return state;
}

/** Every entry of the cache, for callers that read several keys at once. */
export function useResourceEntries<V>(cache: ResourceCache<V>): ReadonlyMap<string, Resource<V>> {
  return useSyncExternalStore(cache.subscribe, cache.entries, cache.entries);
}
