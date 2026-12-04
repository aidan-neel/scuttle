import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";

const WindowFrameSchema = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type WindowFrame = typeof WindowFrameSchema.Type;

const isWindowFrame = Schema.is(WindowFrameSchema);

export const WINDOW_FRAME_FILENAME = "window-frame.json";
export const DEFAULT_WINDOW_FRAME: WindowFrame = { x: 120, y: 120, width: 1280, height: 820 };
export const MIN_WINDOW_SIZE = { width: 640, height: 480 } as const;

const MAX_WINDOW_EXTENT = 16_384;
const MAX_WINDOW_OFFSET = 65_536;
const MIN_VISIBLE_PX = 48;
const SAVE_DELAY_MS = 400;

export interface DisplayArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const overlaps = (frame: WindowFrame, area: DisplayArea) =>
  Math.min(frame.x + frame.width, area.x + area.width) - Math.max(frame.x, area.x) >=
    MIN_VISIBLE_PX &&
  Math.min(frame.y + frame.height, area.y + area.height) - Math.max(frame.y, area.y) >=
    MIN_VISIBLE_PX;

export const normalizeWindowFrame = (
  raw: unknown,
  displays: ReadonlyArray<DisplayArea> = [],
): WindowFrame => {
  if (!isWindowFrame(raw)) return DEFAULT_WINDOW_FRAME;
  const frame = {
    x: Math.round(clamp(raw.x, -MAX_WINDOW_OFFSET, MAX_WINDOW_OFFSET)),
    y: Math.round(clamp(raw.y, -MAX_WINDOW_OFFSET, MAX_WINDOW_OFFSET)),
    width: Math.round(clamp(raw.width, MIN_WINDOW_SIZE.width, MAX_WINDOW_EXTENT)),
    height: Math.round(clamp(raw.height, MIN_WINDOW_SIZE.height, MAX_WINDOW_EXTENT)),
  };
  const usable = displays.filter((area) => area.width > 0 && area.height > 0);
  if (usable.length === 0 || usable.some((area) => overlaps(frame, area))) return frame;
  return { ...frame, x: DEFAULT_WINDOW_FRAME.x, y: DEFAULT_WINDOW_FRAME.y };
};

export const readWindowFrame = (
  userDataDir: string,
  displays: ReadonlyArray<DisplayArea> = [],
): WindowFrame => {
  try {
    const raw = NodeFS.readFileSync(NodePath.join(userDataDir, WINDOW_FRAME_FILENAME), "utf8");
    return normalizeWindowFrame(JSON.parse(raw), displays);
  } catch {
    return DEFAULT_WINDOW_FRAME;
  }
};

export const writeWindowFrame = (userDataDir: string, frame: WindowFrame): void => {
  if (!isWindowFrame(frame)) return;
  try {
    NodeFS.mkdirSync(userDataDir, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(userDataDir, WINDOW_FRAME_FILENAME),
      JSON.stringify(normalizeWindowFrame(frame)),
      "utf8",
    );
  } catch (error) {
    console.warn("[scuttle-desktop] could not save the window frame:", error);
  }
};

interface FrameWindow {
  readonly getFrame: () => WindowFrame;
  readonly isMaximized: () => boolean;
  readonly isMinimized: () => boolean;
  readonly isFullScreen: () => boolean;
  readonly on: (event: "move" | "resize", listener: () => void) => void;
}

export const persistWindowFrame = (
  window: FrameWindow,
  userDataDir: string,
  delayMs = SAVE_DELAY_MS,
) => {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const save = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    try {
      if (window.isMinimized() || window.isMaximized() || window.isFullScreen()) return;
      writeWindowFrame(userDataDir, window.getFrame());
    } catch {
      return;
    }
  };

  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(save, delayMs);
  };

  window.on("move", schedule);
  window.on("resize", schedule);

  return { flush: save };
};
