import { describe, expect, test } from "bun:test";
import {
  type DeviceScreen,
  displayAspect,
  displayRotation,
  encodeInput,
  hidUsage,
  IOS_TAG,
  nextOrientation,
  normalizePointer,
  readTagged,
  toRawPoint,
  wheelSwipe,
} from "../../src/lib/device/deviceInput.ts";

const RECT = { left: 100, top: 50, width: 200, height: 400 };
const portrait: DeviceScreen = { width: 1179, height: 2556, orientation: "portrait" };
const turned = (orientation: DeviceScreen["orientation"]): DeviceScreen => ({
  ...portrait,
  orientation,
});

const decode = (frame: string | Uint8Array) =>
  typeof frame === "string" ? JSON.parse(frame) : readTagged(frame);

describe("pointer normalization", () => {
  test("maps a pointer inside the frame to 0..1 coordinates", () => {
    expect(normalizePointer(200, 150, RECT)).toEqual({ x: 0.5, y: 0.25 });
    expect(normalizePointer(100, 50, RECT)).toEqual({ x: 0, y: 0 });
    expect(normalizePointer(300, 450, RECT)).toEqual({ x: 1, y: 1 });
  });

  test("ignores a pointer outside the frame or a collapsed frame", () => {
    expect(normalizePointer(99, 150, RECT)).toBeNull();
    expect(normalizePointer(200, 451, RECT)).toBeNull();
    expect(normalizePointer(200, 150, { ...RECT, width: 0 })).toBeNull();
  });
});

describe("orientation", () => {
  test("turns a portrait framebuffer to match a landscape or upside-down device", () => {
    expect(displayRotation(null)).toBe(0);
    expect(displayRotation(portrait)).toBe(0);
    expect(displayRotation(turned("landscape_left"))).toBe(90);
    expect(displayRotation(turned("landscape_right"))).toBe(-90);
    expect(displayRotation(turned("portrait_upside_down"))).toBe(180);
  });

  test("leaves a frame that is already wide unturned", () => {
    expect(displayRotation({ width: 2556, height: 1179, orientation: "landscape_left" })).toBe(0);
  });

  test("swaps the visible aspect for a quarter turn", () => {
    expect(displayAspect(portrait, 1)).toBeCloseTo(1179 / 2556);
    expect(displayAspect(turned("landscape_left"), 1)).toBeCloseTo(2556 / 1179);
    expect(displayAspect(null, 0.5)).toBe(0.5);
  });

  test("maps a displayed point back into the raw framebuffer for every rotation", () => {
    const point = { x: 0.25, y: 0.1 };
    expect(toRawPoint(point, portrait)).toEqual(point);
    expect(toRawPoint(point, turned("landscape_left"))).toEqual({ x: 0.1, y: 0.75 });
    expect(toRawPoint(point, turned("landscape_right"))).toEqual({ x: 0.9, y: 0.25 });
    expect(toRawPoint(point, turned("portrait_upside_down"))).toEqual({ x: 0.75, y: 0.9 });
  });

  test("cycles portrait → landscape left → upside down → landscape right", () => {
    expect(nextOrientation("portrait")).toBe("landscape_left");
    expect(nextOrientation("landscape_left")).toBe("portrait_upside_down");
    expect(nextOrientation("landscape_right")).toBe("portrait");
  });
});

describe("wheel scrolling", () => {
  test("turns a downward wheel into an upward finger drag that starts at the pointer", () => {
    const path = wheelSwipe({ x: 0.5, y: 0.5 }, 0, 100, { width: 200, height: 400 });
    expect(path[0]).toEqual({ x: 0.5, y: 0.5 });
    expect(path.at(-1)?.y).toBeCloseTo(0.25);
    expect(path.every((step) => step.x === 0.5)).toBe(true);
  });

  test("clamps the drag inside the screen", () => {
    const path = wheelSwipe({ x: 0.5, y: 0.1 }, 0, 4000, { width: 200, height: 400 });
    expect(path.at(-1)?.y).toBe(0);
  });
});

describe("input encoding", () => {
  test("maps keyboard codes to USB HID usages", () => {
    expect(hidUsage("KeyA")).toBe(0x04);
    expect(hidUsage("KeyZ")).toBe(0x1d);
    expect(hidUsage("Digit1")).toBe(0x1e);
    expect(hidUsage("Digit0")).toBe(0x27);
    expect(hidUsage("Backspace")).toBe(0x2a);
    expect(hidUsage("Enter")).toBe(0x28);
    expect(hidUsage("Escape")).toBe(0x29);
    expect(hidUsage("ArrowUp")).toBe(0x52);
    expect(hidUsage("F13")).toBeNull();
  });

  test("tags serve-sim touch, key, button, and orientation frames", () => {
    const [touch] = encodeInput("ios", {
      kind: "touch",
      phase: "begin",
      point: { x: 0.5, y: 0.25 },
    });
    expect(decode(touch!)).toEqual({
      tag: IOS_TAG.touch,
      payload: { type: "begin", x: 0.5, y: 0.25 },
    });
    const [key] = encodeInput("ios", { kind: "key", phase: "down", code: "KeyH", key: "h" });
    expect(decode(key!)).toEqual({ tag: IOS_TAG.key, payload: { type: "down", usage: 0x0b } });
    const [home] = encodeInput("ios", { kind: "button", button: "home" });
    expect(decode(home!)).toEqual({ tag: IOS_TAG.button, payload: { button: "home" } });
    const [rotate] = encodeInput("ios", { kind: "orientation", orientation: "landscape_left" });
    expect(decode(rotate!)).toEqual({
      tag: IOS_TAG.orientation,
      payload: { orientation: "landscape_left" },
    });
  });

  test("types text on iOS as HID strokes, holding Shift for capitals", () => {
    const frames = encodeInput("ios", { kind: "text", text: "Hi" }).map(decode);
    expect(frames.map((frame) => frame.payload)).toEqual([
      { type: "down", usage: 0xe1 },
      { type: "down", usage: 0x0b },
      { type: "up", usage: 0x0b },
      { type: "up", usage: 0xe1 },
      { type: "down", usage: 0x0c },
      { type: "up", usage: 0x0c },
    ]);
  });

  test("sends serve-emu JSON for Android touch, keys, text, and buttons", () => {
    const one = (event: Parameters<typeof encodeInput>[1]) =>
      encodeInput("android", event).map(decode);
    expect(one({ kind: "touch", phase: "end", point: { x: 0.1, y: 0.2 } })).toEqual([
      { type: "touch", action: "up", x: 0.1, y: 0.2 },
    ]);
    expect(one({ kind: "key", phase: "down", code: "Backspace", key: "Backspace" })).toEqual([
      { type: "key", keycode: 67 },
    ]);
    expect(one({ kind: "key", phase: "down", code: "Escape", key: "Escape" })).toEqual([
      { type: "back" },
    ]);
    expect(one({ kind: "key", phase: "up", code: "KeyA", key: "a" })).toEqual([]);
    expect(one({ kind: "text", text: "hello" })).toEqual([{ type: "text", text: "hello" }]);
    expect(one({ kind: "button", button: "lock" })).toEqual([{ type: "power" }]);
  });
});
