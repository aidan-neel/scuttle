import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus, CloudUser } from "@scuttle/contracts";
import { useSyncExternalStore } from "react";
import { getCloudApi } from "@/components/settings/cloudClient.ts";

export type CloudAccountLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly status: CloudStatus }
  | { readonly kind: "failed"; readonly message: string };

const LOADING: CloudAccountLoad = { kind: "loading" };

let current: CloudAccountLoad = LOADING;
let revision = 0;
const listeners = new Set<() => void>();

const publish = (next: CloudAccountLoad) => {
  current = next;
  for (const listener of listeners) listener();
};

const loadCloudAccount = async (): Promise<CloudAccountLoad> => {
  try {
    const api = await getCloudApi();
    return { kind: "ready", status: await api.getStatus() };
  } catch (error) {
    return {
      kind: "failed",
      message: describeApiError(error, "Could not load Scuttle Cloud settings."),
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
    revision++;
    current = LOADING;
  };
};

const snapshot = () => current;

export const useCloudAccount = (): CloudAccountLoad =>
  useSyncExternalStore(subscribe, snapshot, snapshot);

export const signedInUser = (load: CloudAccountLoad): CloudUser | null =>
  load.kind === "ready" && load.status.account.kind === "signed-in"
    ? load.status.account.user
    : null;

export const signOutOfCloud = async (): Promise<void> => {
  const api = await getCloudApi();
  await api.signOut();
  await refreshCloudAccount();
};
