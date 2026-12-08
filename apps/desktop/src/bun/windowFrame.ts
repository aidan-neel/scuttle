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

const SavedWindowFrameSchema = Schema.Struct({
  version: Schema.optionalKey(Schema.Number),
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  maximized: Schema.optionalKey(Schema.Boolean),
});
type SavedWindowFrame = typeof SavedWindowFrameSchema.Type;

const isWindowFrame = Schema.is(WindowFrameSchema);
const isSavedWindowFrame = Schema.is(SavedWindowFrameSchema);

export interface WindowPlacement {
  readonly frame: WindowFrame;
  readonly maximized: boolean;
}

export const WINDOW_FRAME_FILENAME = "window-frame.json";
export const WINDOW_FRAME_VERSION = 2;
export const DEFAULT_WINDOW_FRAME: WindowFrame = { x: 120, y: 120, width: 1280, height: 820 };
export const MIN_WINDOW_SIZE = { width: 640, height: 480 } as const;
export const MIN_SAVABLE_SIZE = { width: 320, height: 240 } as const;

const MINIMIZED_SENTINEL_OFFSET = -10_000;
const MAX_WINDOW_EXTENT = 16_384;
const MAX_WINDOW_OFFSET = 65_536;
const MIN_VISIBLE_PX = 48;
const DEFAULT_DISPLAY_MARGIN_PX = 48;
const SAVE_DELAY_MS = 400;

export interface DisplayArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ScreenDisplay {
  readonly workArea: DisplayArea;
  readonly isPrimary: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const overlaps = (frame: WindowFrame, area: DisplayArea) =>
  Math.min(frame.x + frame.width, area.x + area.width) - Math.max(frame.x, area.x) >=
    MIN_VISIBLE_PX &&
  Math.min(frame.y + frame.height, area.y + area.height) - Math.max(frame.y, area.y) >=
    MIN_VISIBLE_PX;

const usableAreas = (displays: ReadonlyArray<ScreenDisplay>) =>
  displays.filter(({ workArea }) => workArea.width > 0 && workArea.height > 0);

const primaryArea = (displays: ReadonlyArray<ScreenDisplay>): DisplayArea | null => {
  const usable = usableAreas(displays);
  const primary = usable.find((display) => display.isPrimary) ?? usable[0];

  return primary?.workArea ?? null;
};

const fitExtent = (preferred: number, available: number, minimum: number) =>
  Math.round(Math.min(preferred, Math.max(available - 2 * DEFAULT_DISPLAY_MARGIN_PX, minimum)));

const centerOn = (area: DisplayArea, width: number, height: number): WindowFrame => ({
  x: Math.round(area.x + Math.max((area.width - width) / 2, 0)),
  y: Math.round(area.y + Math.max((area.height - height) / 2, 0)),
  width,
  height,
});

export const defaultWindowFrame = (displays: ReadonlyArray<ScreenDisplay> = []): WindowFrame => {
  const area = primaryArea(displays);
  if (area === null) return DEFAULT_WINDOW_FRAME;

  const width = fitExtent(DEFAULT_WINDOW_FRAME.width, area.width, MIN_WINDOW_SIZE.width);
  const height = fitExtent(DEFAULT_WINDOW_FRAME.height, area.height, MIN_WINDOW_SIZE.height);

  return centerOn(area, width, height);
};

export const isSavableWindowFrame = (frame: unknown): frame is WindowFrame =>
  isWindowFrame(frame) &&
  frame.width >= MIN_SAVABLE_SIZE.width &&
  frame.height >= MIN_SAVABLE_SIZE.height &&
  frame.x > MINIMIZED_SENTINEL_OFFSET &&
  frame.y > MINIMIZED_SENTINEL_OFFSET;

const isPoisonedLegacyFrame = (saved: SavedWindowFrame) =>
  saved.version === undefined &&
  saved.x === 0 &&
  saved.y === 0 &&
  saved.width <= MIN_WINDOW_SIZE.width &&
  saved.height <= MIN_WINDOW_SIZE.height;

export const normalizeWindowFrame = (
  raw: unknown,
  displays: ReadonlyArray<ScreenDisplay> = [],
): WindowFrame => {
  if (!isSavableWindowFrame(raw)) return defaultWindowFrame(displays);

  const frame = {
    x: Math.round(clamp(raw.x, -MAX_WINDOW_OFFSET, MAX_WINDOW_OFFSET)),
    y: Math.round(clamp(raw.y, -MAX_WINDOW_OFFSET, MAX_WINDOW_OFFSET)),
    width: Math.round(clamp(raw.width, MIN_WINDOW_SIZE.width, MAX_WINDOW_EXTENT)),
    height: Math.round(clamp(raw.height, MIN_WINDOW_SIZE.height, MAX_WINDOW_EXTENT)),
  };
  const usable = usableAreas(displays).map((display) => display.workArea);
  if (usable.length === 0 || usable.some((area) => overlaps(frame, area))) return frame;

  const area = primaryArea(displays);
  if (area === null) return frame;

  return centerOn(area, frame.width, frame.height);
};

export const parseWindowPlacement = (
  raw: unknown,
  displays: ReadonlyArray<ScreenDisplay> = [],
): WindowPlacement => {
  const fallback = { frame: defaultWindowFrame(displays), maximized: false };
  if (!isSavedWindowFrame(raw) || isPoisonedLegacyFrame(raw) || !isSavableWindowFrame(raw)) {
    return fallback;
  }

  return { frame: normalizeWindowFrame(raw, displays), maximized: raw.maximized === true };
};

const readSavedJson = (userDataDir: string): unknown => {
  try {
    return JSON.parse(
      NodeFS.readFileSync(NodePath.join(userDataDir, WINDOW_FRAME_FILENAME), "utf8"),
    );
  } catch {
    return null;
  }
};

export const readWindowPlacement = (
  userDataDir: string,
  displays: ReadonlyArray<ScreenDisplay> = [],
): WindowPlacement => parseWindowPlacement(readSavedJson(userDataDir), displays);

export const writeWindowPlacement = (userDataDir: string, placement: WindowPlacement): boolean => {
  if (!isSavableWindowFrame(placement.frame)) return false;

  const saved: SavedWindowFrame = {
    version: WINDOW_FRAME_VERSION,
    ...normalizeWindowFrame(placement.frame),
    maximized: placement.maximized,
  };
  try {
    NodeFS.mkdirSync(userDataDir, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(userDataDir, WINDOW_FRAME_FILENAME),
      JSON.stringify(saved),
      "utf8",
    );
    return true;
  } catch (error) {
    console.warn("[scuttle-desktop] could not save the window frame:", error);
    return false;
  }
};

interface FrameWindow {
  readonly getFrame: () => WindowFrame;
  readonly isMaximized: () => boolean;
  readonly isMinimized: () => boolean;
  readonly isFullScreen: () => boolean;
  readonly on: (event: "move" | "resize" | "close", listener: () => void) => void;
}

export const persistWindowFrame = (
  window: FrameWindow,
  userDataDir: string,
  initial: WindowPlacement,
  delayMs = SAVE_DELAY_MS,
) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let normalFrame = initial.frame;
  let maximized = initial.maximized;

  const capture = () => {
    try {
      if (window.isMinimized() || window.isFullScreen()) return;
      if (window.isMaximized()) {
        maximized = true;
        return;
      }

      const frame = window.getFrame();
      if (!isSavableWindowFrame(frame)) return;
      normalFrame = frame;
      maximized = false;
    } catch {
      return;
    }
  };

  const write = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    writeWindowPlacement(userDataDir, { frame: normalFrame, maximized });
  };

  const save = () => {
    if (closed) return;
    capture();
    write();
  };

  const schedule = () => {
    if (closed) return;
    capture();
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(save, delayMs);
  };

  const close = () => {
    if (closed) return;
    write();
    closed = true;
  };

  window.on("move", schedule);
  window.on("resize", schedule);
  window.on("close", close);
  if (!initial.maximized) capture();

  return { flush: save };
};
