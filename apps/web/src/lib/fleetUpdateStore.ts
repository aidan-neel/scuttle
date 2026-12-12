import { createScuttleUpdateApi, describeApiError, resourceValue } from "@scuttle/client-runtime";
import type { FleetUpdateOverview } from "@scuttle/contracts";
import { useEffect } from "react";
import { installDesktopUpdate, useUpdateSnapshot } from "./appUpdate.ts";
import { getDesktopBridge } from "./desktopBridge.ts";
import { isFleetRunning, reconcileDesktopUpdates } from "./fleetUpdates.ts";
import { createResourceCache, useResource } from "./resourceCache.ts";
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

export function useFleetUpdates(): FleetLoad {
  const { desktopState } = useUpdateSnapshot();
  const state = useResource(fleetCache, KEY, { refreshMs: IDLE_REFRESH_MS });
  const overview = resourceValue(state);
  const running = overview !== undefined && isFleetRunning(overview);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => fleetCache.refresh(KEY), RUNNING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [running]);

  if (overview !== undefined)
    return { kind: "ready", overview: reconcileDesktopUpdates(overview, desktopState) };

  return state.kind === "failed" ? { kind: "error", message: state.error } : { kind: "loading" };
}

export const updateEverywhere = async (): Promise<void> => {
  const overview = await updateApi.updateEverywhere();
  fleetCache.patch(KEY, () => overview);
};

/**
 * Installs this machine's desktop app update once a run asks for it, but never while an agent turn
 * is running, since the install restarts the app. Returns true while it waits on those turns.
 */
export function useDesktopAppInstall(installApp: boolean): boolean {
  const turnRunning = useWorkspaceSelector((s) =>
    s.threads.some(
      (thread) => thread.status.kind === "running" || thread.status.kind === "needs-input",
    ),
  );
  const status = useUpdateSnapshot().desktopState?.status;
  const wanted = installApp && getDesktopBridge() !== null;
  const installable = status === "available" || status === "ready";
  const install = wanted && installable && !turnRunning;

  useEffect(() => {
    if (install) void installDesktopUpdate().catch(() => undefined);
  }, [install]);

  return wanted && turnRunning;
}
