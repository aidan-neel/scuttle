import { describeApiError } from "@scuttle/client-runtime";
import { useEffect, useSyncExternalStore } from "react";
import { readCloudAccount, refreshCloudAccount, useCloudAccount } from "@/lib/cloudAccount.ts";
import {
  activeSyncScope,
  type AutoSyncRun,
  createSyncQueue,
  watchCloudRefresh,
} from "./cloudAutoSync.ts";
import { getCloudApi } from "./cloudClient.ts";
import { hasUnsyncedSettings, type SyncScope, syncSettingsNow } from "./cloudSync.ts";

const DEBOUNCE_MS = 1500;
const CHANGE_EVENTS = ["scuttle:preferences-changed", "scuttle:favorites-changed", "storage"];

const queue = createSyncQueue();
const listeners = new Set<() => void>();
let run: AutoSyncRun = { phase: "idle" };

const publishRun = (next: AutoSyncRun) => {
  run = next;
  for (const listener of listeners) listener();
};

const sameScope = (a: SyncScope | null, b: SyncScope) =>
  a !== null && a.cloudUrl === b.cloudUrl && a.userId === b.userId;

const runSync = async (scope: SyncScope) => {
  publishRun({ phase: "syncing" });
  try {
    const api = await getCloudApi();
    const isCurrent = () => sameScope(activeSyncScope(readCloudAccount()), scope);
    await syncSettingsNow(api, scope, isCurrent);
    publishRun({ phase: "idle" });
  } catch (error) {
    publishRun({ phase: "failed", message: describeApiError(error, "Could not sync settings.") });
  }
  await refreshCloudAccount();
};

/** Applying a pulled snapshot fires the same change events, so a run only follows a real local edit. */
const syncIfChanged = (scope: SyncScope) =>
  queue.request(async () => {
    if (!hasUnsyncedSettings(scope)) return;
    await runSync(scope);
  });

const subscribeRun = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const runSnapshot = () => run;

export const useAutoSyncRun = (): AutoSyncRun =>
  useSyncExternalStore(subscribeRun, runSnapshot, runSnapshot);

export function useCloudAutoSync() {
  const scope = activeSyncScope(useCloudAccount());
  const cloudUrl = scope?.cloudUrl ?? null;
  const userId = scope?.userId ?? null;

  useEffect(() => {
    if (cloudUrl === null || userId === null) return;
    const active = { cloudUrl, userId };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(() => syncIfChanged(active), DEBOUNCE_MS);
    };

    const stop = watchCloudRefresh(window, () => queue.request(() => runSync(active)));
    for (const event of CHANGE_EVENTS) window.addEventListener(event, onChange);

    return () => {
      stop();
      clearTimeout(timer);
      queue.clearPending();
      for (const event of CHANGE_EVENTS) window.removeEventListener(event, onChange);
      publishRun({ phase: "idle" });
    };
  }, [cloudUrl, userId]);
}
