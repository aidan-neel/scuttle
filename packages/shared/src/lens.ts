export const DEFAULT_LENS_SHORTCUT = "mod+shift+space";

export const MIN_LENS_BOX_PX = 10;

export interface LensPoint {
  readonly x: number;
  readonly y: number;
}

export interface LensSize {
  readonly width: number;
  readonly height: number;
}

export interface LensRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LensTextboxPlacement {
  readonly left: number;
  readonly top: number;
  readonly placement: "bottom" | "top" | "right" | "left";
}

export interface LensPromptBox {
  readonly index: number;
  readonly note: string;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const clampWithin = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), Math.max(min, max));

export const normalizeDragRect = (
  start: LensPoint,
  end: LensPoint,
  stageRect: LensSize,
): LensRect => {
  if (!(stageRect.width > 0) || !(stageRect.height > 0)) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const left = clamp(Math.min(start.x, end.x), 0, stageRect.width);
  const right = clamp(Math.max(start.x, end.x), 0, stageRect.width);
  const top = clamp(Math.min(start.y, end.y), 0, stageRect.height);
  const bottom = clamp(Math.max(start.y, end.y), 0, stageRect.height);
  return {
    x: left / stageRect.width,
    y: top / stageRect.height,
    width: (right - left) / stageRect.width,
    height: (bottom - top) / stageRect.height,
  };
};

export const isDragLargeEnough = (
  start: LensPoint,
  end: LensPoint,
  minPx: number = MIN_LENS_BOX_PX,
): boolean => Math.abs(end.x - start.x) >= minPx && Math.abs(end.y - start.y) >= minPx;

export const renumberLensBoxes = <Box extends { readonly index: number }>(
  boxes: ReadonlyArray<Box>,
): Array<Box> => boxes.map((box, position) => ({ ...box, index: position + 1 }));

const TEXTBOX_GAP = 10;
const VIEWPORT_MARGIN = 8;

export const placeLensTextbox = (
  boxPx: LensRect,
  viewport: LensSize,
  cardSize: LensSize,
): LensTextboxPlacement => {
  const maxLeft = viewport.width - cardSize.width - VIEWPORT_MARGIN;
  const maxTop = viewport.height - cardSize.height - VIEWPORT_MARGIN;
  const horizontalLeft = clampWithin(boxPx.x, VIEWPORT_MARGIN, maxLeft);
  const verticalTop = clampWithin(boxPx.y, VIEWPORT_MARGIN, maxTop);

  const bottomTop = boxPx.y + boxPx.height + TEXTBOX_GAP;
  const topTop = boxPx.y - TEXTBOX_GAP - cardSize.height;
  const rightLeft = boxPx.x + boxPx.width + TEXTBOX_GAP;
  const leftLeft = boxPx.x - TEXTBOX_GAP - cardSize.width;
  const maxBottom = viewport.height - VIEWPORT_MARGIN;
  const maxRight = viewport.width - VIEWPORT_MARGIN;

  if (bottomTop >= VIEWPORT_MARGIN && bottomTop + cardSize.height <= maxBottom) {
    return { left: horizontalLeft, top: bottomTop, placement: "bottom" };
  }
  if (topTop >= VIEWPORT_MARGIN && topTop + cardSize.height <= maxBottom) {
    return { left: horizontalLeft, top: topTop, placement: "top" };
  }
  if (rightLeft >= VIEWPORT_MARGIN && rightLeft + cardSize.width <= maxRight) {
    return { left: rightLeft, top: verticalTop, placement: "right" };
  }
  if (leftLeft >= VIEWPORT_MARGIN && leftLeft + cardSize.width <= maxRight) {
    return { left: leftLeft, top: verticalTop, placement: "left" };
  }

  const spaces: ReadonlyArray<{
    readonly placement: LensTextboxPlacement["placement"];
    readonly space: number;
    readonly left: number;
    readonly top: number;
  }> = [
    {
      placement: "bottom",
      space: maxBottom - bottomTop,
      left: horizontalLeft,
      top: clampWithin(bottomTop, VIEWPORT_MARGIN, maxTop),
    },
    {
      placement: "top",
      space: topTop - VIEWPORT_MARGIN,
      left: horizontalLeft,
      top: clampWithin(topTop, VIEWPORT_MARGIN, maxTop),
    },
    {
      placement: "right",
      space: maxRight - rightLeft,
      left: clampWithin(rightLeft, VIEWPORT_MARGIN, maxLeft),
      top: verticalTop,
    },
    {
      placement: "left",
      space: leftLeft - VIEWPORT_MARGIN,
      left: clampWithin(leftLeft, VIEWPORT_MARGIN, maxLeft),
      top: verticalTop,
    },
  ];
  const chosen = spaces.reduce((best, candidate) =>
    candidate.space > best.space ? candidate : best,
  );
  return { left: chosen.left, top: chosen.top, placement: chosen.placement };
};

export const formatLensPrompt = (input: {
  readonly appName: string;
  readonly windowTitle: string;
  readonly boxes: ReadonlyArray<LensPromptBox>;
}): string => {
  const appName = input.appName.trim();
  const windowTitle = input.windowTitle.trim();
  const sameTitle =
    appName.length > 0 &&
    windowTitle.length > 0 &&
    appName.toLowerCase() === windowTitle.toLowerCase();
  const context =
    appName.length === 0
      ? windowTitle
      : windowTitle.length === 0 || sameTitle
        ? appName
        : `${appName} — ${windowTitle}`;
  const header = context.length > 0 ? `[Lens: ${context}]` : "";

  const notes = input.boxes.map((box, position) => {
    const index =
      Number.isFinite(box.index) && box.index >= 1 ? Math.trunc(box.index) : position + 1;
    const note = box.note.trim();
    return `${index}. ${note.length > 0 ? note : "(highlighted region)"}`;
  });

  if (notes.length === 0) return header.length > 0 ? header : "Captured screenshot.";
  if (header.length === 0) return notes.join("\n");
  return `${header}\n\n${notes.join("\n")}`;
};

const slugify = (raw: string): string => {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return cleaned.length > 0 ? cleaned : "capture";
};

const timestampSlug = (capturedAt: string): string => {
  const parsed = new Date(capturedAt);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().replace(/[-:.]/g, "");
  }
  const fallback = capturedAt
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return fallback.length > 0 ? fallback : "capture";
};

export interface LensPromptNote {
  readonly index: number;
  readonly text: string;
}

const LENS_NOTE_LINE_RE = /^(\d+)\.\s+(.*)$/;

export const lensContextLabel = (appName: string, windowTitle: string): string => {
  const title = windowTitle.trim();
  const app = appName.trim();
  if (title.length > 0) return title;
  if (app.length > 0) return app;
  return "Screen";
};

export const lensFullContext = (appName: string, windowTitle: string): string => {
  const app = appName.trim();
  const title = windowTitle.trim();
  if (app.length === 0) return title || "Screen";
  if (title.length === 0 || app.toLowerCase() === title.toLowerCase()) return app;
  return `${app} — ${title}`;
};

export const parseLensPromptNotes = (prompt: string): ReadonlyArray<LensPromptNote> => {
  const notes: LensPromptNote[] = [];
  for (const rawLine of prompt.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = LENS_NOTE_LINE_RE.exec(line);
    if (!match) continue;
    const index = Number(match[1]);
    const text = (match[2] ?? "").trim();
    if (Number.isFinite(index) && text.length > 0) {
      notes.push({ index, text });
    }
  }
  return notes;
};

export const lensFileName = (appName: string, capturedAt: string): string =>
  `lens-${slugify(appName)}-${timestampSlug(capturedAt)}.png`;
