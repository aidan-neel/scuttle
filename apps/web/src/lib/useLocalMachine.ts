import { fetchServerHealth } from "@scuttle/client-runtime";
import type { HealthStatus } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { useEffect, useSyncExternalStore } from "react";
import { getDesktopBridge, resolveDesktopServerUrl } from "./desktopBridge.ts";
import { deriveLocalMachine, type LocalMachine } from "./localMachine.ts";

const REFRESH_MS = 30_000;

let health: HealthStatus | null = null;
let loadedAt = 0;
let loading = false;
const listeners = new Set<() => void>();

export const setLocalHealth = (next: HealthStatus | null) => {
  health = next;
  loadedAt = next === null ? 0 : Date.now();
  for (const listener of listeners) listener();
};

/** The server learns its own linked machine only after its first heartbeat, so health is re-read. */
const refreshLocalHealth = () => {
  if (loading || Date.now() - loadedAt < REFRESH_MS) return;
  loading = true;
  void resolveDesktopServerUrl()
    .then((baseUrl) => Effect.runPromise(fetchServerHealth(baseUrl)))
    .then(setLocalHealth, () => undefined)
    .finally(() => {
      loading = false;
    });
};

let consumers = 0;
let ticker: ReturnType<typeof setInterval> | null = null;

const acquireTicker = () => {
  consumers += 1;
  ticker ??= setInterval(refreshLocalHealth, REFRESH_MS);

  return () => {
    consumers -= 1;
    if (consumers > 0 || ticker === null) return;
    clearInterval(ticker);
    ticker = null;
  };
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const getHealth = () => health;

const desktopServerHost = (): string | null => {
  const bridge = getDesktopBridge();
  if (bridge === null) return null;
  const serverUrl = bridge.info?.serverUrl;

  return serverUrl === undefined || !URL.canParse(serverUrl)
    ? "localhost"
    : new URL(serverUrl).hostname;
};

/** Names the host running the Scuttle server this page talks to, from the viewer's side. */
export function useLocalMachine(): LocalMachine {
  const current = useSyncExternalStore(subscribe, getHealth, getHealth);

  useEffect(() => {
    refreshLocalHealth();

    return acquireTicker();
  }, []);

  return deriveLocalMachine({
    health: current,
    desktopServerHost: desktopServerHost(),
    pageHostname: window.location.hostname,
    userAgent: navigator.userAgent,
  });
}
