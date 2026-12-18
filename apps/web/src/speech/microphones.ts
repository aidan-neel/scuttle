import { useEffect, useSyncExternalStore } from "react";
import {
  readPreferences,
  usePreferences,
  writePreference,
} from "@/components/settings/preferences.ts";
import { listMediaDevices, requestMicrophoneAccess } from "./browserPcmCapture.ts";
import {
  type MicrophoneChoice,
  type MicrophoneInventory,
  NO_MICROPHONES,
  readInventory,
  type SelectedMicrophone,
  selectMicrophone,
} from "./microphoneModel.ts";

let inventory: MicrophoneInventory = NO_MICROPHONES;
let refreshId = 0;
let permission: PermissionStatus | null = null;
let permissionListening = false;
let active = 0;
const listeners = new Set<() => void>();

const queryPermission = async (): Promise<PermissionStatus | null> => {
  try {
    return await navigator.permissions.query({ name: "microphone" });
  } catch {
    // Some browsers reject "microphone"; device labels still show whether access is granted.
    return null;
  }
};

const refresh = () => void refreshMicrophones();

const listenPermission = () => {
  if (permission === null || permissionListening) return;
  permission.addEventListener("change", refresh);
  permissionListening = true;
};

const unlistenPermission = () => {
  if (permission === null || !permissionListening) return;
  permission.removeEventListener("change", refresh);
  permissionListening = false;
};

export async function refreshMicrophones(): Promise<void> {
  const id = ++refreshId;
  const devices = await listMediaDevices();
  permission ??= await queryPermission();
  if (active > 0) listenPermission();
  if (id !== refreshId) return;
  inventory = devices === null ? NO_MICROPHONES : readInventory(devices, permission?.state ?? null);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const acquire = () => {
  active += 1;
  if (active === 1) {
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    listenPermission();
    refresh();
  }
  return () => {
    active -= 1;
    if (active > 0) return;
    navigator.mediaDevices?.removeEventListener("devicechange", refresh);
    unlistenPermission();
    permission = null;
  };
};

const getInventory = () => inventory;

export const useMicrophoneInventory = (enabled = true): MicrophoneInventory => {
  const current = useSyncExternalStore(subscribe, getInventory, () => NO_MICROPHONES);
  useEffect(() => {
    if (!enabled) return;
    return acquire();
  }, [enabled]);

  return current;
};

export const selectedMicrophone = (legacyId: string): SelectedMicrophone =>
  selectMicrophone({ choice: readPreferences().microphone, legacyId, inventory });

export function useSelectedMicrophone(legacyId: string): {
  readonly inventory: MicrophoneInventory;
  readonly selected: SelectedMicrophone;
} {
  const current = useMicrophoneInventory();
  const { microphone } = usePreferences();
  return {
    inventory: current,
    selected: selectMicrophone({ choice: microphone, legacyId, inventory: current }),
  };
}

export const saveMicrophone = (choice: MicrophoneChoice): void =>
  writePreference("microphone", choice);

export async function revealMicrophones(): Promise<void> {
  await requestMicrophoneAccess().catch(() => undefined);
  await refreshMicrophones();
}
