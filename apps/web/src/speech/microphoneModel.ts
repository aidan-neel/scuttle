import * as Schema from "effect/Schema";

export const DEFAULT_MICROPHONE_ID = "default";
const COMMUNICATIONS_ID = "communications";
const ALIAS_IDS: ReadonlySet<string> = new Set([DEFAULT_MICROPHONE_ID, COMMUNICATIONS_ID]);

export const SYSTEM_DEFAULT = "System default";
const SAVED_MICROPHONE = "Saved microphone";

export const MicrophoneChoice = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("default") }),
  Schema.Struct({
    kind: Schema.Literals(["device", "numbered"]),
    id: Schema.String,
    label: Schema.String,
  }),
]);
export type MicrophoneChoice = typeof MicrophoneChoice.Type;

export interface Microphone {
  readonly id: string;
  readonly label: string;
  /** The name carries a position, which changes as devices come and go. */
  readonly numbered: boolean;
}

export type MicrophoneAccess = "granted" | "prompt" | "denied" | "unsupported";

export interface MicrophoneInventory {
  readonly access: MicrophoneAccess;
  readonly connected: boolean;
  readonly devices: ReadonlyArray<Microphone>;
  readonly defaultLabel: string | null;
}

export const NO_MICROPHONES: MicrophoneInventory = {
  access: "unsupported",
  connected: false,
  devices: [],
  defaultLabel: null,
};

export type SelectedMicrophone =
  | { readonly kind: "default"; readonly id: string; readonly label: string | null }
  | { readonly kind: "device"; readonly id: string; readonly label: string }
  | { readonly kind: "missing"; readonly label: string };

export type MediaInput = Pick<MediaDeviceInfo, "kind" | "deviceId" | "groupId" | "label">;

const nameDevices = (inputs: ReadonlyArray<MediaInput>): ReadonlyArray<Microphone> =>
  inputs.map(({ deviceId: id, label }, index) => {
    if (label === "") return { id, label: `Microphone ${index + 1}`, numbered: true };
    const isSameName = (other: MediaInput) => other.label === label;
    if (inputs.filter(isSameName).length === 1) return { id, label, numbered: false };
    const position = inputs.slice(0, index + 1).filter(isSameName).length;
    return { id, label: `${label} ${position}`, numbered: true };
  });

const asDevice = ({ id, label }: { readonly id: string; readonly label: string }) =>
  ({ kind: "device", id, label }) as const;

const findDefaultLabel = (
  inputs: ReadonlyArray<MediaInput>,
  devices: ReadonlyArray<Microphone>,
): string | null => {
  if (devices.length === 1) return devices[0]?.label ?? null;
  const alias = inputs.find((input) => input.deviceId === DEFAULT_MICROPHONE_ID);
  if (alias === undefined || alias.groupId === "") return null;
  const target = inputs.find(
    (input) => input.groupId === alias.groupId && !ALIAS_IDS.has(input.deviceId),
  );
  return devices.find((device) => device.id === target?.deviceId)?.label ?? null;
};

export function readInventory(
  media: ReadonlyArray<MediaInput>,
  permission: PermissionState | null,
): MicrophoneInventory {
  const inputs = media.filter((entry) => entry.kind === "audioinput");
  const named = inputs.some((input) => input.deviceId !== "" && input.label !== "");
  const granted = named || (permission === "granted" && inputs.length === 0);
  const access = permission === "denied" ? "denied" : granted ? "granted" : "prompt";
  const usable = access === "granted" ? inputs.filter((input) => input.deviceId !== "") : [];
  const microphones = nameDevices(usable.filter((input) => !ALIAS_IDS.has(input.deviceId)));
  const communications = usable.filter((input) => input.deviceId === COMMUNICATIONS_ID);
  return {
    access,
    connected: inputs.length > 0,
    devices: [...microphones, ...nameDevices(communications)],
    defaultLabel: findDefaultLabel(inputs, microphones),
  };
}

export type MicrophoneNote =
  | { readonly kind: "denied" }
  | { readonly kind: "none" }
  | { readonly kind: "missing"; readonly label: string }
  | { readonly kind: "allow" };

export function microphoneNote(
  inventory: MicrophoneInventory,
  selected: SelectedMicrophone,
): MicrophoneNote | null {
  if (inventory.access === "denied") return { kind: "denied" };
  if (!inventory.connected && inventory.access !== "unsupported") return { kind: "none" };
  if (selected.kind === "missing") return { kind: "missing", label: selected.label };
  return inventory.access === "prompt" ? { kind: "allow" } : null;
}

export function selectMicrophone(input: {
  readonly choice: MicrophoneChoice | null;
  readonly legacyId: string;
  readonly inventory: MicrophoneInventory;
}): SelectedMicrophone {
  const { choice, inventory } = input;
  const byId = (id: string) => inventory.devices.find((device) => device.id === id);
  const onDefault = {
    kind: "default",
    id: DEFAULT_MICROPHONE_ID,
    label: inventory.defaultLabel,
  } as const;
  if (choice === null) {
    const { legacyId } = input;
    const legacy = byId(legacyId);
    if (legacy !== undefined) return asDevice(legacy);
    if (legacyId === DEFAULT_MICROPHONE_ID || legacyId === "") return onDefault;
    return inventory.access === "granted"
      ? { ...onDefault, id: legacyId }
      : { kind: "device", id: legacyId, label: SAVED_MICROPHONE };
  }
  if (choice.kind === "default") return onDefault;
  if (inventory.access !== "granted") return asDevice(choice);
  const sameName = (device: Microphone) =>
    choice.kind === "device" && !device.numbered && device.label === choice.label;
  const match = byId(choice.id) ?? inventory.devices.find(sameName);
  return match === undefined ? { kind: "missing", label: choice.label } : asDevice(match);
}

export const captureIdOf = (selected: SelectedMicrophone): string =>
  selected.kind === "missing" ? DEFAULT_MICROPHONE_ID : selected.id;

export const listedIdOf = (selected: SelectedMicrophone): string =>
  selected.kind === "device" ? selected.id : DEFAULT_MICROPHONE_ID;

export const microphoneName = (selected: SelectedMicrophone): string =>
  selected.kind === "default" ? (selected.label ?? SYSTEM_DEFAULT) : selected.label;

export const choiceFor = (id: string, inventory: MicrophoneInventory): MicrophoneChoice | null => {
  if (id === DEFAULT_MICROPHONE_ID) return { kind: "default" };
  const device = inventory.devices.find((entry) => entry.id === id);
  if (device === undefined) return null;
  return { kind: device.numbered ? "numbered" : "device", id, label: device.label };
};

export const openedName = (
  wanted: SelectedMicrophone,
  { microphoneId }: { readonly microphoneId: string },
): string | null => {
  if (microphoneId === DEFAULT_MICROPHONE_ID || microphoneId !== captureIdOf(wanted)) return null;
  return wanted.kind === "default" ? SAVED_MICROPHONE : wanted.label;
};

export interface MicrophoneFallback {
  readonly wanted: string | null;
  readonly lost: boolean;
}

export function fallbackFor(
  wanted: SelectedMicrophone,
  opened: { readonly microphoneId: string; readonly lost: boolean },
): MicrophoneFallback | null {
  if (opened.lost) {
    return { wanted: wanted.kind === "device" ? wanted.label : null, lost: true };
  }
  if (wanted.kind === "default") return null;
  const onWanted = wanted.kind === "device" && opened.microphoneId === wanted.id;
  return onWanted ? null : { wanted: wanted.label, lost: false };
}

export function describeFallback(
  fallback: MicrophoneFallback,
  defaultLabel: string | null,
): { readonly title: string; readonly detail: string } {
  const wanted = fallback.wanted ?? "The microphone";
  return {
    title: fallback.lost ? `${wanted} disconnected` : `${wanted} isn’t available`,
    detail: `Listening on ${defaultLabel ?? "the system default"} instead.`,
  };
}
