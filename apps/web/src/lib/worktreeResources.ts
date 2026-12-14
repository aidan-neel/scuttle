import { describeApiError, type Resource } from "@scuttle/client-runtime";
import type { ThreadWorktreeStatus, WorktreeInfo, WorktreeSettings } from "@scuttle/contracts";
import type { Loadable } from "@/components/home/locationSwitcherModel.ts";
import { getPlatformApi } from "./platformEvents.ts";
import { createResourceCache } from "./resourceCache.ts";

export const SETTINGS_KEY = "settings";

/** Git status of each thread's checkout, keyed by thread id. */
export const threadStatusCache = createResourceCache<ThreadWorktreeStatus>({
  fetch: async (threadId) => (await getPlatformApi()).getThreadWorktreeStatus(threadId),
  describeError: (error) => describeApiError(error, "Status unavailable."),
});

/** Each project's worktrees, keyed by project id; the home checkout picker and the thread chip share it. */
export const projectWorktreesCache = createResourceCache<ReadonlyArray<WorktreeInfo>>({
  fetch: async (projectId) => (await getPlatformApi()).listProjectWorktrees(projectId),
  describeError: (error) => describeApiError(error, "Could not list worktrees."),
});

export const worktreeSettingsCache = createResourceCache<WorktreeSettings>({
  fetch: async () => (await getPlatformApi()).getWorktreeSettings(),
  describeError: (error) => describeApiError(error, "Could not load worktree settings."),
});

const STATUS_STALE_MS = 10_000;
const threadStatusSignatures = new Map<string, string>();

/** Refreshes thread checkout status when its checkout or turn state changed, or when cached data aged out. */
export const syncThreadWorktreeStatus = (threadId: string, signature: string): void => {
  const previous = threadStatusSignatures.get(threadId);
  threadStatusSignatures.set(threadId, signature);
  if (previous !== undefined && previous !== signature) {
    threadStatusCache.invalidate(threadId);
    threadStatusCache.refresh(threadId);
    return;
  }
  threadStatusCache.refreshIfStale(threadId, STATUS_STALE_MS);
};

export const evictThreadWorktreeStatus = (threadId: string): void => {
  threadStatusSignatures.delete(threadId);
  threadStatusCache.evict(threadId);
};

/** Warms everything a location or checkout picker shows, so it opens with data. */
export const prefetchWorktreeData = (projectId: string | null, threadId: string | null) => {
  if (projectId !== null) projectWorktreesCache.refresh(projectId);
  if (threadId !== null) threadStatusCache.refresh(threadId);
  worktreeSettingsCache.refresh(SETTINGS_KEY);
};

const WARM_INTERVAL_MS = 5_000;
const lastWarmed = new Map<string, number>();

/** Runs `warm` unless the same key was warmed recently, so repeated hovers don't refetch. */
export const warmOnce = (key: string, warm: () => void, now: number = Date.now()): boolean => {
  const last = lastWarmed.get(key);
  if (last !== undefined && now - last < WARM_INTERVAL_MS) return false;
  lastWarmed.set(key, now);
  warm();

  return true;
};

/** Warms the checkout and location menus from a trigger hover, press, or focus. */
export const warmWorktreeData = (projectId: string | null, threadId: string | null) => {
  warmOnce(`worktrees:${projectId ?? ""}:${threadId ?? ""}`, () =>
    prefetchWorktreeData(projectId, threadId),
  );
};

/** A cached resource as the pickers' `Loadable`: cached data wins over a later error. */
export const toLoadable = <V>(state: Resource<V>): Loadable<V> => {
  switch (state.kind) {
    case "idle":
      return { kind: "idle" };
    case "loading":
      return { kind: "loading" };
    case "failed":
      return { kind: "error", message: state.error };
    case "ready":
    case "revalidating":
      return { kind: "ready", value: state.value };
  }
};
