import type { DeviceServiceState } from "@scuttle/contracts";
import { useSyncExternalStore } from "react";
import { subscribePlatformEvents } from "@/lib/platformEvents.ts";
import { deviceApi } from "./deviceApi.ts";

export type DeviceStateLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly state: DeviceServiceState };

const LOADING: DeviceStateLoad = { kind: "loading" };

let current: DeviceStateLoad = LOADING;
let stopEvents: (() => void) | null = null;
const listeners = new Set<() => void>();

const emit = (next: DeviceStateLoad) => {
  current = next;
  for (const listener of listeners) listener();
};

export const applyDeviceState = (state: DeviceServiceState) => emit({ kind: "ready", state });

const load = async (): Promise<void> => {
  try {
    applyDeviceState(await deviceApi.getState());
  } catch (cause) {
    if (current.kind === "ready") return;
    emit({
      kind: "error",
      message: cause instanceof Error ? cause.message : "Could not read device settings.",
    });
  }
};

let inFlight: Promise<void> | null = null;

/** Concurrent callers share one request; a call after it settles starts a new one. */
export const refreshDeviceState = (): Promise<void> => {
  inFlight ??= load().finally(() => {
    inFlight = null;
  });

  return inFlight;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (stopEvents === null) {
    stopEvents = subscribePlatformEvents((event) => {
      if (event.kind === "device.state.updated") applyDeviceState(event.state);
    });
    void refreshDeviceState();
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || stopEvents === null) return;
    stopEvents();
    stopEvents = null;
  };
};

export const useDeviceState = (): DeviceStateLoad => useSyncExternalStore(subscribe, () => current);
