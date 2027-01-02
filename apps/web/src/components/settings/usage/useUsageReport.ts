import { createScuttleApiClient, describeApiError } from "@scuttle/client-runtime";
import type { UsageProviderFilter, UsageRange, UsageReport } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";

const INDEXING_POLL_MS = 2_000;

const apiClient = createScuttleApiClient();
const reportCache = new Map<string, UsageReport>();
const cacheKey = (range: UsageRange, provider: UsageProviderFilter) => `${range}:${provider}`;

interface UsageReportState {
  readonly report: UsageReport | null;
  readonly error: string | null;
  /** A different range or provider is loading while the previous report stays on screen. */
  readonly switching: boolean;
  readonly refreshing: boolean;
  readonly refresh: () => void;
}

export function useUsageReport(range: UsageRange, provider: UsageProviderFilter): UsageReportState {
  const [report, setReport] = useState<UsageReport | null>(
    () => reportCache.get(cacheKey(range, provider)) ?? null,
  );
  const [fetching, setFetching] = useState(report === null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestCount, setRequestCount] = useState(0);
  const forceRef = useRef(false);

  useEffect(() => {
    const key = cacheKey(range, provider);
    const cached = reportCache.get(key);
    if (cached !== undefined) setReport(cached);
    setError(null);

    let active = true;
    const force = forceRef.current;
    forceRef.current = false;
    setFetching(true);
    if (force) setRefreshing(true);

    void apiClient
      .getUsage({ range, provider, ...(force ? { refresh: true } : { progressive: true }) })
      .then((next) => {
        if (!active) return;
        reportCache.set(key, next);
        setReport(next);
      })
      .catch((cause: unknown) => {
        if (active) setError(describeApiError(cause, "Could not load usage."));
      })
      .finally(() => {
        if (!active) return;
        setFetching(false);
        setRefreshing(false);
      });

    return () => {
      active = false;
    };
  }, [range, provider, requestCount]);

  useEffect(() => {
    if (!report?.indexing || fetching || error !== null) return;
    const timer = window.setTimeout(
      () => setRequestCount((count) => count + 1),
      report.totals.processedTokens === 0 ? 350 : INDEXING_POLL_MS,
    );
    return () => window.clearTimeout(timer);
  }, [report, fetching, error]);

  const refresh = () => {
    if (refreshing) return;
    forceRef.current = true;
    setRequestCount((count) => count + 1);
  };

  const shown = report !== null && report.range === range && report.provider === provider;
  return { report, error, switching: fetching && report !== null && !shown, refreshing, refresh };
}
