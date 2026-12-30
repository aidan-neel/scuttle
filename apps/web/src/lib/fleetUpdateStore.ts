import { createScuttleUpdateApi, describeApiError, resourceValue } from "@scuttle/client-runtime";
import type { FleetUpdateOverview } from "@scuttle/contracts";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { checkDesktopUpdate, installDesktopUpdate, useUpdateSnapshot } from "./appUpdate.ts";
import { getDesktopBridge } from "./desktopBridge.ts";
import {
  type FleetSummary,
  type FleetUpdateToast,
  isFleetRunning,
  reconcileDesktopUpdates,
  summarizeFleet,
  summarizeUpdateCompletion,
} from "./fleetUpdates.ts";
import { createResourceCache, pollWhileVisible, useResource } from "./resourceCache.ts";
import { useWorkspaceSelector } from "./workspace.tsx";

export type FleetLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly overview: FleetUpdateOverview };

const KEY = "fleet";
const IDLE_REFRESH_MS = 30_000;
const RUNNING_REFRESH_MS = 1_500;

const updateApi = createScuttleUpdateApi();

const fleetCache = createResourceCache<FleetUpdateOverview>({
  fetch: () => updateApi.getFleet(),
  describeError: (error) => describeApiError(error, "Couldn’t check for updates."),
});

export const refreshFleetUpdates = () => fleetCache.invalidate(KEY);

interface FleetActions {
  readonly starting: boolean;
  readonly checking: boolean;
  readonly startError: string | null;
  readonly updateEnvironment: (environmentId: string) => Promise<void>;
}

export const updateEnvironment = async (environmentId: string): Promise<void> => {
  setActions({ starting: true, startError: null });

  try {
    const overview = await updateApi.updateEnvironment(environmentId);
    fleetCache.patch(KEY, () => overview);
  } catch (error) {
    setActions({ startError: describeApiError(error, "Couldn’t start updates.") });
    throw error;
  } finally {
    setActions({ starting: false });
  }
};

let actions: FleetActions = {
  starting: false,
  checking: false,
  startError: null,
  updateEnvironment,
};
let panelOpen = false;
let toast: FleetUpdateToast | null = null;
let lastSummary: FleetSummary | undefined;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

const publish = () => {
  for (const listener of listeners) listener();
};

const setActions = (patch: Partial<FleetActions>) => {
  actions = { ...actions, ...patch };
  publish();
};

export const useFleetUpdateActions = (): FleetActions =>
  useSyncExternalStore(subscribe, () => actions);

export const clearFleetStartError = (): void => setActions({ startError: null });

export const useUpdateToast = (): FleetUpdateToast | null =>
  useSyncExternalStore(subscribe, () => toast);

export const dismissUpdateToast = (): void => {
  if (toast === null) return;

  toast = null;
  publish();
};

export const setUpdatePanelOpen = (open: boolean): void => {
  panelOpen = open;
  if (open) dismissUpdateToast();
};

export const notifyFleetSummary = (summary: FleetSummary | undefined): void => {
  if (summary === undefined) return;

  const previous = lastSummary;
  lastSummary = summary;
  if (panelOpen || !previous?.running || summary.running) return;

  toast = summarizeUpdateCompletion(previous, summary);
  publish();
};

export function useFleetUpdates(): FleetLoad {
  const { desktopState } = useUpdateSnapshot();
  const state = useResource(fleetCache, KEY, { refreshMs: IDLE_REFRESH_MS });
  const raw = resourceValue(state);
  const overview = raw === undefined ? undefined : reconcileDesktopUpdates(raw, desktopState);
  const running = overview !== undefined && isFleetRunning(overview);

  useEffect(() => {
    if (overview !== undefined) notifyFleetSummary(summarizeFleet(overview));
  }, [overview]);

  useEffect(() => {
    if (!running) return;
    return pollWhileVisible(
      () => fleetCache.refresh(KEY),
      RUNNING_REFRESH_MS,
      () => fleetCache.refreshIfStale(KEY, RUNNING_REFRESH_MS),
    );
  }, [running]);

  if (overview !== undefined) return { kind: "ready", overview };

  return state.kind === "failed" ? { kind: "error", message: state.error } : { kind: "loading" };
}

export const updateEverywhere = async (): Promise<void> => {
  if (actions.starting) return;

  setActions({ starting: true, startError: null });

  try {
    const overview = await updateApi.updateEverywhere();
    fleetCache.patch(KEY, () => overview);
  } catch (error) {
    const detail = describeApiError(error, "Couldn’t start updates.");
    toast = {
      id: `start-error:${detail}`,
      tone: "error",
      title: "Couldn’t update Scuttle",
      detail,
    };
    setActions({ startError: detail });
    throw error;
  } finally {
    setActions({ starting: false });
  }
};

export const checkFleetUpdates = async (): Promise<void> => {
  if (actions.checking) return;

  setActions({ checking: true });

  try {
    const { WEB_APP_BUILD_ID } = await import("./webBuild.ts");
    const results = await Promise.allSettled([
      updateApi.checkAll({ clientBuildId: WEB_APP_BUILD_ID }),
      getDesktopBridge() === null ? undefined : checkDesktopUpdate(),
    ]);
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  } finally {
    fleetCache.refresh(KEY);
    setActions({ checking: false });
  }
};

const NEEDS_FRESH_DESKTOP_CHECK: ReadonlySet<string> = new Set(["idle", "up-to-date", "error"]);

/**
 * Installs this machine's desktop app update once a run asks for it, but never while an agent turn
 * is running, since the install restarts the app. Returns true while it waits on those turns.
 */
export function useDesktopAppInstall(installApp: boolean, checkedAt?: string): boolean {
  const turnRunning = useWorkspaceSelector((s) =>
    s.threads.some((thread) => isThreadBusy(thread.status)),
  );
  const status = useUpdateSnapshot().desktopState?.status;
  const wanted = installApp && getDesktopBridge() !== null;
  const needsCheck = wanted && (status === undefined || NEEDS_FRESH_DESKTOP_CHECK.has(status));
  const installable = status === "available" || status === "ready";
  const install = wanted && installable && !turnRunning;
  const checkedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!wanted) {
      checkedForRef.current = null;
      return;
    }
    const key = checkedAt ?? "requested";
    if (!needsCheck || checkedForRef.current === key) return;
    checkedForRef.current = key;
    void checkDesktopUpdate().catch(() => undefined);
  }, [wanted, needsCheck, checkedAt]);

  useEffect(() => {
    if (install) void installDesktopUpdate().catch(() => undefined);
  }, [install]);

  return wanted && turnRunning;
}
