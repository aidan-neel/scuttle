import { fetchServerHealth } from "@scuttle/client-runtime";
import type { HealthStatus } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { useEffect, useSyncExternalStore } from "react";
import { getDesktopBridge, resolveDesktopServerUrl } from "./desktopBridge.ts";
import { deriveLocalMachine, type LocalMachine } from "./localMachine.ts";

let health: HealthStatus | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

export const setLocalHealth = (next: HealthStatus | null) => {
  health = next;
  pending = next === null ? null : Promise.resolve();
  for (const listener of listeners) listener();
};

const loadLocalHealth = () => {
  pending ??= resolveDesktopServerUrl()
    .then((baseUrl) => Effect.runPromise(fetchServerHealth(baseUrl)))
    .then(setLocalHealth)
    .catch(() => {
      pending = null;
    });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const getHealth = () => health;

/** Names the host running the Scuttle server this page talks to, from the viewer's side. */
export function useLocalMachine(): LocalMachine {
  const current = useSyncExternalStore(subscribe, getHealth, getHealth);

  useEffect(loadLocalHealth, []);

  return deriveLocalMachine({
    health: current,
    desktop: getDesktopBridge() !== null,
    pageHostname: window.location.hostname,
    userAgent: navigator.userAgent,
  });
}
