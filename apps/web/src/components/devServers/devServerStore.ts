import { describeApiError } from "@scuttle/client-runtime";
import { useSyncExternalStore } from "react";
import { subscribePlatformEvents } from "@/lib/platformEvents.ts";
import { getDevServerApi } from "./devServerClient.ts";
import {
  applyDevServerEvent,
  type DevServerPushEvent,
  type DevServersState,
  isDevServerEvent,
} from "./devServerState.ts";

const LOADING: DevServersState = { kind: "loading" };

let current: DevServersState = LOADING;
let stopEvents: (() => void) | null = null;
const listeners = new Set<() => void>();

const emit = (next: DevServersState) => {
  current = next;
  for (const listener of listeners) listener();
};

/** Applies a push event, or the snapshot an action returned before its push arrives. */
export const dispatchDevServerEvent = (event: DevServerPushEvent) => {
  if (current.kind !== "ready") return;
  emit({ kind: "ready", ...applyDevServerEvent(current, event) });
};

export const refreshDevServers = async (): Promise<void> => {
  try {
    const api = await getDevServerApi();
    const [servers, tunnels] = await Promise.all([api.listDevServers(), api.listTunnels()]);
    emit({ kind: "ready", servers, tunnels });
  } catch (cause) {
    if (current.kind === "ready") return;
    emit({ kind: "error", message: describeApiError(cause, "Couldn’t load dev servers.") });
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (stopEvents === null) {
    stopEvents = subscribePlatformEvents((event) => {
      if (isDevServerEvent(event)) dispatchDevServerEvent(event);
    });
    void refreshDevServers();
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || stopEvents === null) return;
    stopEvents();
    stopEvents = null;
    current = LOADING;
  };
};

const read = () => current;

export const useDevServers = (): DevServersState => useSyncExternalStore(subscribe, read, read);
