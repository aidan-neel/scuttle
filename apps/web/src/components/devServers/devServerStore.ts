import { describeApiError, type Resource, resourceValue } from "@scuttle/client-runtime";
import { useSyncExternalStore } from "react";
import { subscribePlatformEvents } from "@/lib/platformEvents.ts";
import { createResourceCache } from "@/lib/resourceCache.ts";
import { getDevServerApi } from "./devServerClient.ts";
import {
  applyDevServerEvent,
  type DevServerPushEvent,
  type DevServerRegistry,
  type DevServersState,
  isDevServerEvent,
} from "./devServerState.ts";

const KEY = "registry";
const FRESH_MS = 3_000;

const registry = createResourceCache<DevServerRegistry>({
  fetch: async () => {
    const api = await getDevServerApi();
    const [servers, tunnels] = await Promise.all([api.listDevServers(), api.listTunnels()]);
    return { servers, tunnels };
  },
  describeError: (cause) => describeApiError(cause, "Couldn’t load dev servers."),
});

let stopEvents: (() => void) | null = null;
let subscribers = 0;
let refreshedAt = 0;
let teardownScheduled = false;

/** Applies a push event, or the snapshot an action returned before its push arrives. */
export const dispatchDevServerEvent = (event: DevServerPushEvent) =>
  registry.patch(KEY, (current) => applyDevServerEvent(current, event));

/** Revalidates the list; the last list stays on screen while it loads and if it fails. */
export const refreshDevServers = () => {
  refreshedAt = Date.now();
  registry.refresh(KEY);
};

/** Opening the popover skips the fetch when a list landed in the last few seconds. */
export const refreshDevServersIfStale = () => {
  const fresh =
    Date.now() - refreshedAt < FRESH_MS && resourceValue(registry.get(KEY)) !== undefined;
  if (!fresh) refreshDevServers();
};

const subscribe = (listener: () => void) => {
  const unsubscribe = registry.subscribe(listener);
  subscribers += 1;
  teardownScheduled = false;
  if (stopEvents === null) {
    stopEvents = subscribePlatformEvents((event) => {
      if (isDevServerEvent(event)) dispatchDevServerEvent(event);
    });
    refreshDevServers();
  }

  return () => {
    unsubscribe();
    subscribers -= 1;
    if (subscribers > 0 || stopEvents === null || teardownScheduled) return;
    teardownScheduled = true;
    queueMicrotask(() => {
      if (!teardownScheduled || subscribers > 0 || stopEvents === null) return;
      teardownScheduled = false;
      stopEvents();
      stopEvents = null;
      refreshedAt = 0;
      registry.invalidate(KEY);
    });
  };
};

const toState = (state: Resource<DevServerRegistry>): DevServersState => {
  const value = resourceValue(state);
  if (value !== undefined) return { kind: "ready", ...value };

  return state.kind === "failed" ? { kind: "error", message: state.error } : { kind: "loading" };
};

let lastEntry: Resource<DevServerRegistry> | null = null;
let lastState: DevServersState = { kind: "loading" };

const read = (): DevServersState => {
  const entry = registry.get(KEY);
  if (entry !== lastEntry) {
    lastEntry = entry;
    lastState = toState(entry);
  }
  return lastState;
};

export const useDevServers = (): DevServersState => useSyncExternalStore(subscribe, read, read);
