import { scopedKey, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { type WorkspaceTarget, describeApiError, type GitTargetRef } from "@scuttle/client-runtime";
import type { GitStatus } from "@scuttle/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createLruCache } from "@/lib/lruCache.ts";
import { getGitApi } from "./gitApi.ts";

export interface GitStatusState {
  readonly status: GitStatus | null;
  readonly error: string | null;
  readonly loading: boolean;
  readonly refresh: () => Promise<void>;
  readonly replace: (status: GitStatus) => void;
}

const GIT_STATUS_TTL_MS = 30_000;

interface CachedGitStatus {
  readonly status: GitStatus;
  readonly fetchedAt: number;
}

const statusCache = createLruCache<string, CachedGitStatus>(64);
const lastRefreshKeys = createLruCache<string, string>(256, {
  maxWeight: 64 * 1024,
  weigh: (key, value) => key.length + value.length,
});
const inFlightRequests = new Map<string, Promise<GitStatus>>();

const targetCacheKey = (target: GitTargetRef) => `${target.projectId}:${target.threadId ?? ""}`;

const fetchGitStatus = (
  cacheKey: string,
  target: GitTargetRef,
  workspace: WorkspaceTarget,
): Promise<GitStatus> => {
  const existing = inFlightRequests.get(cacheKey);
  if (existing !== undefined) return existing;
  const request = (async () => {
    const api = await getGitApi(workspace);
    const next = await api.getGitStatus(target);
    statusCache.set(cacheKey, { status: next, fetchedAt: Date.now() });
    return next;
  })().finally(() => {
    if (inFlightRequests.get(cacheKey) === request) {
      inFlightRequests.delete(cacheKey);
    }
  });
  inFlightRequests.set(cacheKey, request);
  return request;
};

export function useGitStatus(
  target: GitTargetRef,
  refreshKey: string,
  options?: { readonly paused?: boolean; readonly skip?: boolean },
): GitStatusState {
  const paused = options?.paused ?? false;
  const skip = options?.skip ?? false;
  const workspace = useWorkspaceTarget();
  const cacheKey = scopedKey(workspace, targetCacheKey(target));
  const activeKeyRef = useRef(cacheKey);
  useLayoutEffect(() => {
    activeKeyRef.current = cacheKey;
  }, [cacheKey]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [state, setState] = useState<{
    readonly key: string;
    readonly status: GitStatus | null;
    readonly error: string | null;
  }>(() => ({
    key: cacheKey,
    status: statusCache.get(cacheKey)?.status ?? null,
    error: null,
  }));
  const [loading, setLoading] = useState(false);

  const load = async (isActive: () => boolean) => {
    setLoading(true);
    try {
      const next = await fetchGitStatus(cacheKey, target, workspace);
      if (refreshKey !== "") lastRefreshKeys.set(cacheKey, refreshKey);
      if (isActive()) {
        setState({ key: cacheKey, status: next, error: null });
      }
    } catch (cause) {
      if (isActive()) {
        setState((prev) => ({
          key: cacheKey,
          status: prev.key === cacheKey ? prev.status : (statusCache.get(cacheKey)?.status ?? null),
          error: describeApiError(cause, "Could not read Git status."),
        }));
      }
    }
    if (isActive()) setLoading(false);
  };

  useEffect(() => {
    let active = true;
    const cached = statusCache.get(cacheKey);
    setState({ key: cacheKey, status: cached?.status ?? null, error: null });
    if (skip) return;
    if (paused && cached !== undefined) {
      setLoading(false);
      return () => {
        active = false;
      };
    }
    const isFresh = cached !== undefined && Date.now() - cached.fetchedAt < GIT_STATUS_TTL_MS;
    const prevRefreshKey = lastRefreshKeys.get(cacheKey);
    const refreshKeyChanged =
      refreshKey !== "" && prevRefreshKey !== undefined && prevRefreshKey !== refreshKey;
    if (!paused && isFresh && !refreshKeyChanged) {
      if (refreshKey !== "" && prevRefreshKey === undefined) {
        lastRefreshKeys.set(cacheKey, refreshKey);
      }
      setLoading(false);
      return () => {
        active = false;
      };
    }
    void load(() => active && mountedRef.current && activeKeyRef.current === cacheKey);
    return () => {
      active = false;
    };
  }, [cacheKey, refreshKey, paused, skip]);

  const current = state.key === cacheKey;
  return {
    status: current ? state.status : (statusCache.get(cacheKey)?.status ?? null),
    error: current ? state.error : null,
    loading,
    refresh: () => load(() => mountedRef.current && activeKeyRef.current === cacheKey),
    replace: (next) => {
      statusCache.set(cacheKey, { status: next, fetchedAt: Date.now() });
      if (refreshKey !== "") lastRefreshKeys.set(cacheKey, refreshKey);
      setState({ key: cacheKey, status: next, error: null });
    },
  };
}
