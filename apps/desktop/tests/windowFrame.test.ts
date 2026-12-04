import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  DEFAULT_WINDOW_FRAME,
  normalizeWindowFrame,
  persistWindowFrame,
  readWindowFrame,
  WINDOW_FRAME_FILENAME,
  type WindowFrame,
  writeWindowFrame,
} from "../src/bun/windowFrame.ts";

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-window-frame-"));
  tempDirs.push(dir);
  return dir;
};

const writeRaw = (dir: string, contents: string) =>
  NodeFS.writeFileSync(NodePath.join(dir, WINDOW_FRAME_FILENAME), contents, "utf8");

afterEach(() => {
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const display = { x: 0, y: 0, width: 1920, height: 1080 };

describe("normalizeWindowFrame", () => {
  it("keeps a valid saved frame", () => {
    const frame = { x: 0, y: 25, width: 1440, height: 940 };
    expect(normalizeWindowFrame(frame, [display])).toEqual(frame);
  });

  it("raises tiny dimensions to the minimum window size", () => {
    expect(normalizeWindowFrame({ x: 10, y: 10, width: 200, height: 90 })).toEqual({
      x: 10,
      y: 10,
      width: 640,
      height: 480,
    });
  });

  it("falls back to the default frame for malformed values", () => {
    expect(normalizeWindowFrame(null)).toEqual(DEFAULT_WINDOW_FRAME);
    expect(normalizeWindowFrame({ x: 0, y: 0, width: "wide", height: 800 })).toEqual(
      DEFAULT_WINDOW_FRAME,
    );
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

  it("moves a frame that sits on a disconnected display back to the default position", () => {
    expect(normalizeWindowFrame({ x: 4000, y: 200, width: 1200, height: 800 }, [display])).toEqual({
      x: DEFAULT_WINDOW_FRAME.x,
      y: DEFAULT_WINDOW_FRAME.y,
      width: 1200,
      height: 800,
    });
  });

  it("keeps a frame that reaches a secondary display", () => {
    const secondary = { x: 1920, y: 0, width: 2560, height: 1440 };
    const frame = { x: 2400, y: 100, width: 1200, height: 800 };
    expect(normalizeWindowFrame(frame, [display, secondary])).toEqual(frame);
  });
});

describe("readWindowFrame", () => {
  it("uses the default frame when nothing was saved", () => {
    expect(readWindowFrame(makeTempDir())).toEqual(DEFAULT_WINDOW_FRAME);
  });

  it("uses the default frame when the file holds corrupt JSON", () => {
    const dir = makeTempDir();
    writeRaw(dir, "{ not json");
    expect(readWindowFrame(dir)).toEqual(DEFAULT_WINDOW_FRAME);
  });

  it("round-trips a frame written by writeWindowFrame", () => {
    const dir = makeTempDir();
    writeWindowFrame(dir, { x: 0, y: 25, width: 1440, height: 940 });
    expect(readWindowFrame(dir, [display])).toEqual({ x: 0, y: 25, width: 1440, height: 940 });
  });

  it("clamps a saved frame that is too small", () => {
    const dir = makeTempDir();
    writeRaw(dir, JSON.stringify({ x: 5, y: 5, width: 100, height: 100 }));
    expect(readWindowFrame(dir)).toEqual({ x: 5, y: 5, width: 640, height: 480 });
  });
});

describe("persistWindowFrame", () => {
  const fakeWindow = (frame: WindowFrame, state: { maximized?: boolean } = {}) => {
    const listeners = new Map<string, () => void>();
    return {
      listeners,
      window: {
        getFrame: () => frame,
        isMaximized: () => state.maximized === true,
        isMinimized: () => false,
        isFullScreen: () => false,
        on: (event: "move" | "resize", listener: () => void) => {
          listeners.set(event, listener);
        },
      },
    };
  };

  it("saves the frame after a move once the debounce settles", async () => {
    const dir = makeTempDir();
    const frame = { x: 0, y: 25, width: 1440, height: 940 };
    const { window, listeners } = fakeWindow(frame);
    persistWindowFrame(window, dir, 5);
    listeners.get("move")?.();
    listeners.get("resize")?.();
    expect(NodeFS.existsSync(NodePath.join(dir, WINDOW_FRAME_FILENAME))).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(readWindowFrame(dir)).toEqual(frame);
  });

  it("flushes a pending save immediately", () => {
    const dir = makeTempDir();
    const frame = { x: 40, y: 50, width: 1000, height: 700 };
    const { window, listeners } = fakeWindow(frame);
    const persisted = persistWindowFrame(window, dir, 10_000);
    listeners.get("resize")?.();
    persisted.flush();
    expect(readWindowFrame(dir)).toEqual(frame);
  });

  it("keeps the last normal frame while the window is maximized", () => {
    const dir = makeTempDir();
    writeWindowFrame(dir, { x: 0, y: 25, width: 1440, height: 940 });
    const { window } = fakeWindow({ x: 0, y: 0, width: 2560, height: 1400 }, { maximized: true });
    persistWindowFrame(window, dir).flush();
    expect(readWindowFrame(dir)).toEqual({ x: 0, y: 25, width: 1440, height: 940 });
  });
});
