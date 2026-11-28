import { describeApiError, type GitTargetRef } from "@scuttle/client-runtime";
import type { GitStatus } from "@scuttle/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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

const statusCache = new Map<string, CachedGitStatus>();
const lastRefreshKeys = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<GitStatus>>();

const targetCacheKey = (target: GitTargetRef) => `${target.projectId}:${target.threadId ?? ""}`;

const fetchGitStatus = (cacheKey: string, target: GitTargetRef): Promise<GitStatus> => {
  const existing = inFlightRequests.get(cacheKey);
  if (existing !== undefined) return existing;
  const request = (async () => {
    const api = await getGitApi();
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
  options?: { readonly paused?: boolean },
): GitStatusState {
  const paused = options?.paused ?? false;
  const cacheKey = targetCacheKey(target);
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
  const [status, setStatus] = useState<GitStatus | null>(
    () => statusCache.get(cacheKey)?.status ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async (isActive: () => boolean) => {
    setLoading(true);
    try {
      const next = await fetchGitStatus(cacheKey, target);
      lastRefreshKeys.set(cacheKey, refreshKey);
      if (isActive()) {
        setStatus(next);
        setError(null);
      }
    } catch (cause) {
      if (isActive()) setError(describeApiError(cause, "Could not read Git status."));
    }
    if (isActive()) setLoading(false);
  };

  useEffect(() => {
    let active = true;
    const cached = statusCache.get(cacheKey);
    setStatus(cached?.status ?? null);
    setError(null);
    if (paused && cached !== undefined) {
      setLoading(false);
      return () => {
        active = false;
      };
    }
    const isFresh = cached !== undefined && Date.now() - cached.fetchedAt < GIT_STATUS_TTL_MS;
    const prevRefreshKey = lastRefreshKeys.get(cacheKey);
    const refreshKeyChanged = prevRefreshKey !== undefined && prevRefreshKey !== refreshKey;
    if (!paused && isFresh && !refreshKeyChanged) {
      if (prevRefreshKey === undefined) {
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
  }, [cacheKey, refreshKey, paused]);

  return {
    status,
    error,
    loading,
    refresh: () => load(() => mountedRef.current && activeKeyRef.current === cacheKey),
    replace: (next) => {
      statusCache.set(cacheKey, { status: next, fetchedAt: Date.now() });
      lastRefreshKeys.set(cacheKey, refreshKey);
      setStatus(next);
      setError(null);
    },
  };
}
