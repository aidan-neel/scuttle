import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  DEFAULT_WINDOW_FRAME,
  defaultWindowFrame,
  isSavableWindowFrame,
  normalizeWindowFrame,
  persistWindowFrame,
  readWindowPlacement,
  WINDOW_FRAME_FILENAME,
  type WindowFrame,
  type WindowPlacement,
  writeWindowPlacement,
} from "../src/bun/windowFrame.ts";

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-window-frame-"));
  tempDirs.push(dir);
  return dir;
};

const framePath = (dir: string) => NodePath.join(dir, WINDOW_FRAME_FILENAME);

const writeRaw = (dir: string, contents: unknown) =>
  NodeFS.writeFileSync(framePath(dir), JSON.stringify(contents), "utf8");

const readRaw = (dir: string): unknown => JSON.parse(NodeFS.readFileSync(framePath(dir), "utf8"));

afterEach(() => {
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const fullHd = { workArea: { x: 0, y: 0, width: 1920, height: 1040 }, isPrimary: true };
const savedFrame = { x: 200, y: 90, width: 1440, height: 900 };
const normal = (frame: WindowFrame): WindowPlacement => ({ frame, maximized: false });

describe("defaultWindowFrame", () => {
  it("centers the default size on the primary display work area", () => {
    const secondary = { workArea: { x: -2560, y: 0, width: 2560, height: 1400 }, isPrimary: false };
    expect(defaultWindowFrame([secondary, fullHd])).toEqual({
      x: 320,
      y: 110,
      width: 1280,
      height: 820,
    });
  });

  it("shrinks to fit a small or high-DPI work area", () => {
    const scaled = { workArea: { x: 0, y: 0, width: 1280, height: 672 }, isPrimary: true };
    expect(defaultWindowFrame([scaled])).toEqual({ x: 48, y: 48, width: 1184, height: 576 });
  });

  it("never goes below the minimum window size", () => {
    const tiny = { workArea: { x: 0, y: 0, width: 700, height: 500 }, isPrimary: true };
    expect(defaultWindowFrame([tiny])).toEqual({ x: 30, y: 10, width: 640, height: 480 });
  });

  it("uses the fixed default when no display is reported", () => {
    expect(defaultWindowFrame([])).toEqual(DEFAULT_WINDOW_FRAME);
  });
});

describe("isSavableWindowFrame", () => {
  it("rejects the zero frame a closed window reports", () => {
    expect(isSavableWindowFrame({ x: 0, y: 0, width: 0, height: 0 })).toBe(false);
  });

  it("rejects the Win32 minimized sentinel frame", () => {
    expect(isSavableWindowFrame({ x: -32_000, y: -32_000, width: 160, height: 28 })).toBe(false);
    expect(isSavableWindowFrame({ x: -16_000, y: -16_000, width: 1200, height: 800 })).toBe(false);
  });

  it("accepts a real frame, including one on a display left of the primary", () => {
    expect(isSavableWindowFrame(savedFrame)).toBe(true);
    expect(isSavableWindowFrame({ x: -2400, y: 100, width: 1200, height: 800 })).toBe(true);
  });
});

describe("normalizeWindowFrame", () => {
  it("keeps a valid saved frame", () => {
    expect(normalizeWindowFrame(savedFrame, [fullHd])).toEqual(savedFrame);
  });

  it("raises small but real dimensions to the minimum window size", () => {
    expect(normalizeWindowFrame({ x: 10, y: 10, width: 400, height: 300 })).toEqual({
      x: 10,
      y: 10,
      width: 640,
      height: 480,
    });
  });

  it("uses the centered default for degenerate or malformed values", () => {
    const centered = defaultWindowFrame([fullHd]);
    expect(normalizeWindowFrame({ x: 0, y: 0, width: 0, height: 0 }, [fullHd])).toEqual(centered);
    expect(normalizeWindowFrame(null, [fullHd])).toEqual(centered);
    expect(normalizeWindowFrame({ x: 0, y: 0, width: Number.NaN, height: 800 })).toEqual(
      DEFAULT_WINDOW_FRAME,
    );
  });

  it("caps absurd sizes and rounds fractional pixels", () => {
    expect(normalizeWindowFrame({ x: 10.4, y: 20.6, width: 99_999, height: 900.5 })).toEqual({
      x: 10,
      y: 21,
      width: 16_384,
      height: 901,
    });
  });

  it("recenters a frame left on a disconnected display onto the primary display", () => {
    expect(normalizeWindowFrame({ x: 4000, y: 200, width: 1200, height: 800 }, [fullHd])).toEqual({
      x: 360,
      y: 120,
      width: 1200,
      height: 800,
    });
  });

  it("keeps a frame that reaches a secondary display", () => {
    const secondary = { workArea: { x: 1920, y: 0, width: 2560, height: 1440 }, isPrimary: false };
    const frame = { x: 2400, y: 100, width: 1200, height: 800 };
    expect(normalizeWindowFrame(frame, [fullHd, secondary])).toEqual(frame);
  });
});

describe("readWindowPlacement", () => {
  it("centers the default frame when nothing was saved", () => {
    expect(readWindowPlacement(makeTempDir(), [fullHd])).toEqual({
      frame: defaultWindowFrame([fullHd]),
      maximized: false,
    });
  });

  it("centers the default frame when the file holds corrupt JSON", () => {
    const dir = makeTempDir();
    NodeFS.writeFileSync(framePath(dir), "{ not json", "utf8");
    expect(readWindowPlacement(dir, [fullHd]).frame).toEqual(defaultWindowFrame([fullHd]));
  });

  it("heals an unversioned top-left 640x480 frame written by the old clamp", () => {
    const dir = makeTempDir();
    writeRaw(dir, { x: 0, y: 0, width: 640, height: 480 });
    expect(readWindowPlacement(dir, [fullHd])).toEqual({
      frame: { x: 320, y: 110, width: 1280, height: 820 },
      maximized: false,
    });
  });

  it("keeps a deliberate top-left 640x480 frame once it is versioned", () => {
    const dir = makeTempDir();
    writeRaw(dir, { version: 2, x: 0, y: 0, width: 640, height: 480, maximized: false });
    expect(readWindowPlacement(dir, [fullHd]).frame).toEqual({
      x: 0,
      y: 0,
      width: 640,
      height: 480,
    });
  });

  it("reads a valid unversioned frame from older releases", () => {
    const dir = makeTempDir();
    writeRaw(dir, savedFrame);
    expect(readWindowPlacement(dir, [fullHd])).toEqual(normal(savedFrame));
  });

  it("round-trips a maximized placement with its restore bounds", () => {
    const dir = makeTempDir();
    writeWindowPlacement(dir, { frame: savedFrame, maximized: true });
    expect(readRaw(dir)).toEqual({ version: 2, ...savedFrame, maximized: true });
    expect(readWindowPlacement(dir, [fullHd])).toEqual({ frame: savedFrame, maximized: true });
  });
});

describe("writeWindowPlacement", () => {
  it("refuses a zero frame and keeps the existing saved frame", () => {
    const dir = makeTempDir();
    writeWindowPlacement(dir, normal(savedFrame));
    expect(writeWindowPlacement(dir, normal({ x: 0, y: 0, width: 0, height: 0 }))).toBe(false);
    expect(readWindowPlacement(dir, [fullHd])).toEqual(normal(savedFrame));
  });

  it("refuses the Win32 minimized frame and keeps the existing saved frame", () => {
    const dir = makeTempDir();
    writeWindowPlacement(dir, normal(savedFrame));
    const minimized = { x: -32_000, y: -32_000, width: 160, height: 28 };
    expect(writeWindowPlacement(dir, normal(minimized))).toBe(false);
    expect(readWindowPlacement(dir, [fullHd])).toEqual(normal(savedFrame));
  });
});

type Listener = () => void;

const fakeWindow = (initialFrame: WindowFrame) => {
  const listeners = new Map<string, Listener[]>();
  const state = { frame: initialFrame, maximized: false, minimized: false, closed: false };
  const emit = (event: string) => {
    for (const listener of listeners.get(event) ?? []) listener();
  };
  const window = {
    getFrame: () => (state.closed ? { x: 0, y: 0, width: 0, height: 0 } : state.frame),
    isMaximized: () => !state.closed && state.maximized,
    isMinimized: () => !state.closed && state.minimized,
    isFullScreen: () => false,
    on: (event: "move" | "resize" | "close", listener: Listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
  };

  return { window, state, emit };
};

describe("persistWindowFrame", () => {
  it("saves the frame after a move once the debounce settles", async () => {
    const dir = makeTempDir();
    const { window, emit } = fakeWindow(savedFrame);
    persistWindowFrame(window, dir, normal(savedFrame), 5);
    emit("move");
    emit("resize");
    expect(NodeFS.existsSync(framePath(dir))).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(readWindowPlacement(dir, [fullHd])).toEqual(normal(savedFrame));
  });

  it("flushes a pending save immediately", () => {
    const dir = makeTempDir();
    const frame = { x: 40, y: 50, width: 1000, height: 700 };
    const { window, emit } = fakeWindow(frame);
    const persisted = persistWindowFrame(window, dir, normal(savedFrame), 10_000);
    emit("resize");
    persisted.flush();
    expect(readWindowPlacement(dir, [fullHd])).toEqual(normal(frame));
  });

  it("keeps the last live frame when quit flushes after the window closed", () => {
    const dir = makeTempDir();
    const moved = { x: 300, y: 120, width: 1500, height: 880 };
    const { window, state, emit } = fakeWindow(savedFrame);
    const persisted = persistWindowFrame(window, dir, normal(savedFrame), 10_000);
    state.frame = moved;
    emit("move");
    state.closed = true;
    emit("close");
    persisted.flush();
    expect(readRaw(dir)).toEqual({ version: 2, ...moved, maximized: false });
  });

  it("keeps the last live frame when the window is gone before close fires", () => {
    const dir = makeTempDir();
    const { window, state } = fakeWindow(savedFrame);
    const persisted = persistWindowFrame(window, dir, normal(savedFrame), 10_000);
    state.closed = true;
    persisted.flush();
    expect(readWindowPlacement(dir, [fullHd])).toEqual(normal(savedFrame));
  });

  it("ignores the minimized sentinel frame and saves the frame from before minimize", () => {
    const dir = makeTempDir();
    const { window, state, emit } = fakeWindow(savedFrame);
    const persisted = persistWindowFrame(window, dir, normal(savedFrame), 10_000);
    state.minimized = true;
    state.frame = { x: -32_000, y: -32_000, width: 160, height: 28 };
    emit("move");
    emit("resize");
    persisted.flush();
    expect(readWindowPlacement(dir, [fullHd])).toEqual(normal(savedFrame));
  });

  it("saves maximized with the unmaximized restore bounds", () => {
    const dir = makeTempDir();
    const { window, state, emit } = fakeWindow(savedFrame);
    persistWindowFrame(window, dir, normal(savedFrame), 10_000);
    state.maximized = true;
    state.frame = { x: -8, y: -8, width: 1936, height: 1056 };
    emit("resize");
    emit("close");
    expect(readWindowPlacement(dir, [fullHd])).toEqual({ frame: savedFrame, maximized: true });
  });

  it("keeps restore bounds and maximized state for a window that opened maximized", () => {
    const dir = makeTempDir();
    const { window, state } = fakeWindow(savedFrame);
    const persisted = persistWindowFrame(window, dir, { frame: savedFrame, maximized: true });
    state.maximized = true;
    state.frame = { x: -8, y: -8, width: 1936, height: 1056 };
    persisted.flush();
    expect(readWindowPlacement(dir, [fullHd])).toEqual({ frame: savedFrame, maximized: true });
  });

  it("clears maximized once the user restores the window", () => {
    const dir = makeTempDir();
    const restored = { x: 250, y: 100, width: 1300, height: 860 };
    const { window, state, emit } = fakeWindow(savedFrame);
    const persisted = persistWindowFrame(window, dir, { frame: savedFrame, maximized: true });
    state.frame = restored;
    emit("resize");
    persisted.flush();
    expect(readWindowPlacement(dir, [fullHd])).toEqual(normal(restored));
  });

  it("stops saving once the window closed", () => {
    const dir = makeTempDir();
    const { window, state, emit } = fakeWindow(savedFrame);
    const persisted = persistWindowFrame(window, dir, normal(savedFrame), 10_000);
    emit("close");
    NodeFS.rmSync(framePath(dir));
    state.frame = { x: 0, y: 0, width: 640, height: 480 };
    emit("resize");
    persisted.flush();
    expect(NodeFS.existsSync(framePath(dir))).toBe(false);
  });
});
