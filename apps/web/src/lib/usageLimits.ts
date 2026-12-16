import { createScuttleUsageLimitsApi, describeApiError } from "@scuttle/client-runtime";
import type { ProviderUsageLimitSnapshot, UsageLimitsReport } from "@scuttle/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { perWorkspace, LOCAL, targetBaseUrl, useWorkspaceTarget } from "./workspaceScope.ts";
import { usePlatformEvents } from "./platformEvents.ts";

export type UsageLimitsRefresh =
  | { readonly kind: "idle" }
  | { readonly kind: "refreshing" }
  | { readonly kind: "failed"; readonly message: string };

export type UsageLimitsState =
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly report: UsageLimitsReport;
      readonly refresh: UsageLimitsRefresh;
    }
  | { readonly kind: "error"; readonly message: string };

export interface UsageLimitsSource {
  readonly getLimits: (options?: { readonly refresh?: boolean }) => Promise<UsageLimitsReport>;
}

export interface UsageLimitsStore {
  readonly read: () => UsageLimitsState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly load: (refresh?: boolean) => Promise<void>;
  readonly applySnapshot: (snapshot: ProviderUsageLimitSnapshot) => void;
}

const STALE_MS = 60_000;
const LOAD_FAILED = "Could not load plan limits.";

export const createUsageLimitsStore = (
  source: UsageLimitsSource,
  now: () => number = Date.now,
): UsageLimitsStore => {
  const listeners = new Set<() => void>();
  let state: UsageLimitsState = { kind: "loading" };
  let fetchedAtMs = 0;
  let inflight: Promise<void> | null = null;

  const publish = (next: UsageLimitsState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const settle = (cause: unknown) => {
    const message = describeApiError(cause, LOAD_FAILED);
    publish(
      state.kind === "ready"
        ? { ...state, refresh: { kind: "failed", message } }
        : { kind: "error", message },
    );
  };

  const load = (refresh = false): Promise<void> => {
    if (inflight !== null) return inflight;
    if (!refresh && state.kind === "ready" && now() - fetchedAtMs < STALE_MS) {
      return Promise.resolve();
    }
    if (state.kind === "ready") publish({ ...state, refresh: { kind: "refreshing" } });
    if (state.kind === "error") publish({ kind: "loading" });

    inflight = source
      .getLimits(refresh ? { refresh: true } : undefined)
      .then((report) => {
        fetchedAtMs = now();
        publish({ kind: "ready", report, refresh: { kind: "idle" } });
      }, settle)
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  const applySnapshot = (snapshot: ProviderUsageLimitSnapshot) => {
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

  return { read: () => state, subscribe, load, applySnapshot };
};

const usageFor = perWorkspace((target) =>
  createUsageLimitsStore({
    getLimits: async (options) =>
      createScuttleUsageLimitsApi(await targetBaseUrl(target)).getLimits(options),
  }),
);

export const loadUsageLimits = usageFor(LOCAL).load;

export function useUsageLimits(): UsageLimitsState {
  const usageLimits = usageFor(useWorkspaceTarget());
  const current = useSyncExternalStore(usageLimits.subscribe, usageLimits.read, usageLimits.read);

  useEffect(() => {
    void usageLimits.load();
  }, [usageLimits]);

  usePlatformEvents((event) => {
    if (event.kind === "usageLimits.updated") usageLimits.applySnapshot(event.snapshot);
  });

  return current;
}
