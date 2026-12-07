import type { DevicePlatform } from "@scuttle/contracts";

export type DeviceOrientation =
  | "portrait"
  | "portrait_upside_down"
  | "landscape_left"
  | "landscape_right";

export interface DeviceScreen {
  readonly width: number;
  readonly height: number;
  readonly orientation: DeviceOrientation;
}

export interface NormalizedPoint {
  readonly x: number;
  readonly y: number;
}

export interface FrameRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export type TouchPhase = "begin" | "move" | "end";
export type HardwareButton = "home" | "lock" | "appSwitcher";

export type DeviceInputEvent =
  | { readonly kind: "touch"; readonly phase: TouchPhase; readonly point: NormalizedPoint }
  | {
      readonly kind: "key";
      readonly phase: "down" | "up";
      readonly code: string;
      readonly key: string;
    }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "button"; readonly button: HardwareButton }
  | { readonly kind: "orientation"; readonly orientation: DeviceOrientation };

export type InputFrame = string | Uint8Array<ArrayBuffer>;

export const IOS_TAG = {
  touch: 0x03,
  button: 0x04,
  key: 0x06,
  orientation: 0x07,
  screenConfig: 0x82,
  inputAdmitted: 0x83,
} as const;

const ORIENTATION_CYCLE: ReadonlyArray<DeviceOrientation> = [
  "portrait",
  "landscape_left",
  "portrait_upside_down",
  "landscape_right",
];

export const nextOrientation = (current: DeviceOrientation): DeviceOrientation =>
  ORIENTATION_CYCLE[(ORIENTATION_CYCLE.indexOf(current) + 1) % ORIENTATION_CYCLE.length] ??
  "portrait";

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** A pointer position as 0..1 coordinates of the displayed frame, or null outside it. */
export const normalizePointer = (
  clientX: number,
  clientY: number,
  rect: FrameRect,
): NormalizedPoint | null => {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;

  return { x, y };
};

export const clampPointer = (
  clientX: number,
  clientY: number,
  rect: FrameRect,
): NormalizedPoint => ({
  x: clamp01((clientX - rect.left) / Math.max(1, rect.width)),
  y: clamp01((clientY - rect.top) / Math.max(1, rect.height)),
});

/**
 * Degrees the client turns a frame so it reads upright. serve-sim keeps a portrait
 * framebuffer while the device is rotated; a frame that is already wide needs no turn.
 */
export const displayRotation = (screen: DeviceScreen | null): 0 | 90 | -90 | 180 => {
  if (screen === null || screen.width > screen.height) return 0;
  switch (screen.orientation) {
    case "landscape_left":
      return 90;
    case "landscape_right":
      return -90;
    case "portrait_upside_down":
      return 180;
    case "portrait":
      return 0;
  }
};

export const displayAspect = (screen: DeviceScreen | null, fallback: number): number => {
  if (screen === null || screen.height <= 0) return fallback;
  const ratio = screen.width / screen.height;

  return Math.abs(displayRotation(screen)) === 90 ? 1 / ratio : ratio;
};

/** Maps a point in the displayed frame back into the device's raw framebuffer. */
export const toRawPoint = (
  point: NormalizedPoint,
  screen: DeviceScreen | null,
): NormalizedPoint => {
  switch (displayRotation(screen)) {
    case 90:
      return { x: point.y, y: 1 - point.x };
    case -90:
      return { x: 1 - point.y, y: point.x };
    case 180:
      return { x: 1 - point.x, y: 1 - point.y };
    case 0:
      return point;
  }
};

const SWIPE_STEPS = 6;
const WHEEL_TRAVEL = 0.6;

/** A wheel turn as a short finger drag; scrolling down moves the finger up. */
export const wheelSwipe = (
  start: NormalizedPoint,
  deltaX: number,
  deltaY: number,
  rect: Pick<FrameRect, "width" | "height">,
): ReadonlyArray<NormalizedPoint> => {
  const dx = Math.max(-WHEEL_TRAVEL, Math.min(WHEEL_TRAVEL, deltaX / Math.max(1, rect.width)));
  const dy = Math.max(-WHEEL_TRAVEL, Math.min(WHEEL_TRAVEL, deltaY / Math.max(1, rect.height)));

  return Array.from({ length: SWIPE_STEPS + 1 }, (_, step) => ({
    x: clamp01(start.x - (dx * step) / SWIPE_STEPS),
    y: clamp01(start.y - (dy * step) / SWIPE_STEPS),
  }));
};

const HID_USAGE: Readonly<Record<string, number>> = {
  Enter: 0x28,
  Escape: 0x29,
  Backspace: 0x2a,
  Tab: 0x2b,
  Space: 0x2c,
  Minus: 0x2d,
  Equal: 0x2e,
  BracketLeft: 0x2f,
  BracketRight: 0x30,
  Backslash: 0x31,
  Semicolon: 0x33,
  Quote: 0x34,
  Backquote: 0x35,
  Comma: 0x36,
  Period: 0x37,
  Slash: 0x38,
  Delete: 0x4c,
  ArrowRight: 0x4f,
  ArrowLeft: 0x50,
  ArrowDown: 0x51,
  ArrowUp: 0x52,
  ShiftLeft: 0xe1,
  ShiftRight: 0xe5,
  ControlLeft: 0xe0,
  AltLeft: 0xe2,
  MetaLeft: 0xe3,
};

/** USB HID keyboard usage for a `KeyboardEvent.code`, or null for keys iOS cannot receive. */
export const hidUsage = (code: string): number | null => {
  if (/^Key[A-Z]$/.test(code)) return 0x04 + code.charCodeAt(3) - 65;
  if (/^Digit[1-9]$/.test(code)) return 0x1e + code.charCodeAt(5) - 49;
  if (code === "Digit0") return 0x27;

  return HID_USAGE[code] ?? null;
};

const SHIFTED: Readonly<Record<string, string>> = {
  "!": "Digit1",
  "@": "Digit2",
  "#": "Digit3",
  $: "Digit4",
  "%": "Digit5",
  "^": "Digit6",
  "&": "Digit7",
  "*": "Digit8",
  "(": "Digit9",
  ")": "Digit0",
  _: "Minus",
  "+": "Equal",
  ":": "Semicolon",
  '"': "Quote",
  "?": "Slash",
  "<": "Comma",
  ">": "Period",
};

const PLAIN: Readonly<Record<string, string>> = {
  " ": "Space",
  "-": "Minus",
  "=": "Equal",
  ";": "Semicolon",
  "'": "Quote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  "\n": "Enter",
};

/** The physical key and Shift state that types one character, or null when none does. */
export const keyForCharacter = (
  character: string,
): { readonly code: string; readonly shift: boolean } | null => {
  if (/^[a-z]$/.test(character)) return { code: `Key${character.toUpperCase()}`, shift: false };
  if (/^[A-Z]$/.test(character)) return { code: `Key${character}`, shift: true };
  if (/^[0-9]$/.test(character)) return { code: `Digit${character}`, shift: false };
  const plain = PLAIN[character];
  if (plain !== undefined) return { code: plain, shift: false };
  const shifted = SHIFTED[character];

  return shifted === undefined ? null : { code: shifted, shift: true };
};

const ANDROID_KEYCODE: Readonly<Record<string, number>> = {
  ArrowUp: 19,
  ArrowDown: 20,
  ArrowLeft: 21,
  ArrowRight: 22,
  Tab: 61,
  Enter: 66,
  Backspace: 67,
  Delete: 112,
};

const encoder = new TextEncoder();

export const taggedJson = (tag: number, payload: unknown): Uint8Array<ArrayBuffer> => {
  const json = encoder.encode(JSON.stringify(payload));
  const frame = new Uint8Array(1 + json.length);
  frame[0] = tag;
  frame.set(json, 1);

  return frame;
};

const decoder = new TextDecoder();

/** Splits a serve-sim reply into its tag and JSON body; the body is null when absent or unreadable. */
export const readTagged = (bytes: Uint8Array): { tag: number; payload: unknown } | null => {
  const tag = bytes[0];
  if (tag === undefined) return null;
  if (bytes.length === 1) return { tag, payload: null };
  try {
    return { tag, payload: JSON.parse(decoder.decode(bytes.subarray(1))) };
  } catch {
    return { tag, payload: null };
  }
};

const iosKeyStrokes = (code: string, shift: boolean): ReadonlyArray<InputFrame> => {
  const usage = hidUsage(code);
  if (usage === null) return [];
  const press = [
    taggedJson(IOS_TAG.key, { type: "down", usage }),
    taggedJson(IOS_TAG.key, { type: "up", usage }),
  ];
  if (!shift) return press;
  const shiftUsage = 0xe1;

  return [
    taggedJson(IOS_TAG.key, { type: "down", usage: shiftUsage }),
    ...press,
    taggedJson(IOS_TAG.key, { type: "up", usage: shiftUsage }),
  ];
};

const encodeIos = (event: DeviceInputEvent): ReadonlyArray<InputFrame> => {
  switch (event.kind) {
    case "touch":
      return [taggedJson(IOS_TAG.touch, { type: event.phase, ...event.point })];
    case "key": {
      const usage = hidUsage(event.code);
      return usage === null ? [] : [taggedJson(IOS_TAG.key, { type: event.phase, usage })];
    }
    case "text":
      return [...event.text].flatMap((character) => {
        const key = keyForCharacter(character);
        return key === null ? [] : iosKeyStrokes(key.code, key.shift);
      });
    case "button":
      return [
        taggedJson(IOS_TAG.button, {
          button: event.button === "appSwitcher" ? "app_switcher" : event.button,
        }),
      ];
    case "orientation":
      return [taggedJson(IOS_TAG.orientation, { orientation: event.orientation })];
  }
};

const ANDROID_ACTION: Record<TouchPhase, string> = { begin: "down", move: "move", end: "up" };
const ANDROID_BUTTON: Record<HardwareButton, string> = {
  home: "home",
  lock: "power",
  appSwitcher: "recents",
};

const encodeAndroid = (event: DeviceInputEvent): ReadonlyArray<InputFrame> => {
  switch (event.kind) {
    case "touch":
      return [
        JSON.stringify({ type: "touch", action: ANDROID_ACTION[event.phase], ...event.point }),
      ];
    case "key": {
      if (event.phase !== "down") return [];
      if (event.key === "Escape") return [JSON.stringify({ type: "back" })];
      const keycode = ANDROID_KEYCODE[event.key];
      if (keycode !== undefined) return [JSON.stringify({ type: "key", keycode })];
      return event.key.length === 1 ? [JSON.stringify({ type: "text", text: event.key })] : [];
    }
    case "text":
      return event.text.length === 0 ? [] : [JSON.stringify({ type: "text", text: event.text })];
    case "button":
      return [JSON.stringify({ type: ANDROID_BUTTON[event.button] })];
    case "orientation":
      return [];
  }
};

/** The wire frames for one input event: tagged binary for serve-sim, JSON text for serve-emu. */
export const encodeInput = (
  platform: DevicePlatform,
  event: DeviceInputEvent,
): ReadonlyArray<InputFrame> => (platform === "ios" ? encodeIos(event) : encodeAndroid(event));
