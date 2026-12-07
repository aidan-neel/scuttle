import { createScuttleUsageLimitsApi, describeApiError } from "@scuttle/client-runtime";
import type { ProviderUsageLimitSnapshot, UsageLimitsReport } from "@scuttle/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { usePlatformEvents } from "./platformEvents.ts";

export type UsageLimitsState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly report: UsageLimitsReport; readonly refreshing: boolean }
  | { readonly kind: "error"; readonly message: string };

const STALE_MS = 60_000;

const api = createScuttleUsageLimitsApi();
const listeners = new Set<() => void>();
let state: UsageLimitsState = { kind: "loading" };
let fetchedAtMs = 0;
let inflight: Promise<void> | null = null;

const publish = (next: UsageLimitsState) => {
  state = next;
  for (const listener of listeners) listener();
};

export const loadUsageLimits = (refresh = false): Promise<void> => {
  if (inflight !== null) return inflight;
  if (!refresh && state.kind === "ready" && Date.now() - fetchedAtMs < STALE_MS) {
    return Promise.resolve();
  }
  if (state.kind === "ready") publish({ ...state, refreshing: true });

  inflight = api
    .getLimits(refresh ? { refresh: true } : undefined)
    .then((report) => {
      fetchedAtMs = Date.now();
      publish({ kind: "ready", report, refreshing: false });
    })
    .catch((cause: unknown) => {
      publish(
        state.kind === "ready"
          ? { ...state, refreshing: false }
          : { kind: "error", message: describeApiError(cause, "Could not load plan limits.") },
      );
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
};

export const applyUsageLimitSnapshot = (snapshot: ProviderUsageLimitSnapshot): void => {
  if (state.kind !== "ready") return;
  const current = state.report.providers;
  const index = current.findIndex((entry) => entry.providerId === snapshot.providerId);
  const providers = index === -1 ? [...current, snapshot] : current.with(index, snapshot);
  publish({ ...state, report: { ...state.report, providers } });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const readState = () => state;

export function useUsageLimits(): UsageLimitsState {
  const current = useSyncExternalStore(subscribe, readState, readState);

  useEffect(() => {
    void loadUsageLimits();
  }, []);

  usePlatformEvents((event) => {
    if (event.kind === "usageLimits.updated") applyUsageLimitSnapshot(event.snapshot);
  });

  return current;
}
