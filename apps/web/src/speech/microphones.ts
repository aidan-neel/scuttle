import { useSyncExternalStore } from "react";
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
const listeners = new Set<() => void>();

const queryPermission = async (): Promise<PermissionStatus | null> => {
  try {
    return await navigator.permissions.query({ name: "microphone" });
  } catch {
    // Firefox before 131 rejects "microphone"; the device labels still show whether access is granted.
    return null;
  }
};

const refresh = () => void refreshMicrophones();

export async function refreshMicrophones(): Promise<void> {
  const id = ++refreshId;
  const devices = await listMediaDevices();
  permission ??= await queryPermission();
  permission?.addEventListener("change", refresh);
  if (id !== refreshId) return;
  inventory = devices === null ? NO_MICROPHONES : readInventory(devices, permission?.state ?? null);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (listeners.size === 1) {
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    navigator.mediaDevices?.removeEventListener("devicechange", refresh);
    permission?.removeEventListener("change", refresh);
    permission = null;
  };
};

const getInventory = () => inventory;

export const useMicrophoneInventory = (): MicrophoneInventory =>
  useSyncExternalStore(subscribe, getInventory, () => NO_MICROPHONES);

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
