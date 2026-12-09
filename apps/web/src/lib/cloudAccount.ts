import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus, CloudUser } from "@scuttle/contracts";
import { useSyncExternalStore } from "react";
import { resetLinkedEnvironmentsCache } from "@/components/environment/linkedEnvironments.ts";
import { getCloudApi } from "@/components/settings/cloudClient.ts";

export type CloudAccountLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly status: CloudStatus }
  | { readonly kind: "failed"; readonly message: string };

const LOADING: CloudAccountLoad = { kind: "loading" };

const RETRY_MS = 15_000;

let current: CloudAccountLoad = LOADING;
let revision = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const accountIdentity = (load: CloudAccountLoad): string | null =>
  load.kind === "ready" && load.status.account.kind === "signed-in"
    ? load.status.account.user.id
    : null;

/** A failed load retries while anything still watches, so a slow server start recovers on its own. */
const publish = (next: CloudAccountLoad) => {
  const previousUser = accountIdentity(current);
  const nextUser = accountIdentity(next);
  current = next;
  if (previousUser !== null && previousUser !== nextUser) resetLinkedEnvironmentsCache();
  clearTimeout(retryTimer);
  if (next.kind === "failed" && listeners.size > 0) {
    retryTimer = setTimeout(() => void refreshCloudAccount(), RETRY_MS);
  }
  for (const listener of listeners) listener();
};

const loadCloudAccount = async (): Promise<CloudAccountLoad> => {
  try {
    const api = await getCloudApi();
    return { kind: "ready", status: await api.getStatus() };
  } catch (error) {
    return {
      kind: "failed",
      message: describeApiError(error, "Could not load Scuttle Connect settings."),
    };
  }
};

export const setCloudStatus = (status: CloudStatus): void => {
  revision++;
  publish({ kind: "ready", status });
};

/** A later write or refresh wins over a slower earlier one. */
export const refreshCloudAccount = async (): Promise<void> => {
  const at = ++revision;
  const next = await loadCloudAccount();
  if (at === revision) publish(next);
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (listeners.size === 1) void refreshCloudAccount();

  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearTimeout(retryTimer);
    revision++;
    current = LOADING;
  };
};

const snapshot = () => current;

export const readCloudAccount = (): CloudAccountLoad => current;

export const useCloudAccount = (): CloudAccountLoad =>
  useSyncExternalStore(subscribe, snapshot, snapshot);

export const signedInUser = (load: CloudAccountLoad): CloudUser | null =>
  load.kind === "ready" && load.status.account.kind === "signed-in"
    ? load.status.account.user
    : null;

export const signOutOfCloud = async (): Promise<void> => {
  const api = await getCloudApi();
  await api.signOut();
  resetLinkedEnvironmentsCache();
  await refreshCloudAccount();
};
