import { createScuttlePlatformApi, type ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { ServerPushEvent } from "@scuttle/contracts";
import { useEffect, useRef } from "react";
import { getDesktopBridge } from "./desktopBridge.ts";

type Listener = (event: ServerPushEvent) => void;
const listeners = new Set<Listener>();

export const emitPlatformEvents = (events: ReadonlyArray<ServerPushEvent>): void => {
  if (listeners.size === 0 || events.length === 0) return;
  for (const event of events) {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }
};

export const subscribePlatformEvents = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function usePlatformEvents(handler: Listener): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => subscribePlatformEvents((event) => ref.current(event)), []);
}

let cachedApi: ScuttlePlatformApi | null = null;
let cachedApiPromise: Promise<ScuttlePlatformApi> | null = null;

export const getPlatformApi = (): Promise<ScuttlePlatformApi> => {
  if (cachedApi !== null) return Promise.resolve(cachedApi);
  if (cachedApiPromise !== null) return cachedApiPromise;
  const bridge = typeof window !== "undefined" ? getDesktopBridge() : null;
  if (bridge === null) {
    cachedApi = createScuttlePlatformApi("");
    return Promise.resolve(cachedApi);
  }
  if (bridge.info !== undefined) {
    cachedApi = createScuttlePlatformApi(bridge.info.serverUrl);
    return Promise.resolve(cachedApi);
  }
  cachedApiPromise = bridge.getDesktopInfo().then((info) => {
    cachedApi = createScuttlePlatformApi(info.serverUrl);
    return cachedApi;
  });
  return cachedApiPromise;
};
