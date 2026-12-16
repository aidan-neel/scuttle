import type { LensBox, LensCaptureSession } from "@scuttle/contracts";
import { type LensRect, placeLensTextbox } from "@scuttle/shared/lens";

export interface LensViewport {
  readonly width: number;
  readonly height: number;
}

export interface LensImageRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export const LENS_TEXTBOX_CARD = { width: 296, height: 48 } as const;

export const LENS_TAG_SIZE = { width: 210, height: 26 } as const;

export const clampLensNumber = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), Math.max(min, max));

export const makeLensBoxId = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `lens-box-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const computeLensImageRect = (
  session: LensCaptureSession,
  viewport: LensViewport,
): LensImageRect => {
  const { windowBounds, monitorBounds } = session;
  if (windowBounds !== null && monitorBounds !== null && monitorBounds.scaleFactor > 0) {
    const scale = monitorBounds.scaleFactor;
    const logicalWidth = monitorBounds.width / scale;
    const logicalHeight = monitorBounds.height / scale;
    if (
      Math.abs(viewport.width - logicalWidth) <= 2 &&
      Math.abs(viewport.height - logicalHeight) <= 2
    ) {
      return {
        left: (windowBounds.x - monitorBounds.x) / scale,
        top: (windowBounds.y - monitorBounds.y) / scale,
        width: windowBounds.width / scale,
        height: windowBounds.height / scale,
      };
    }
  }

  const imageWidth = Math.max(1, session.imageWidth);
  const imageHeight = Math.max(1, session.imageHeight);
  const padX = 28;
  const padTop = 28;
  const padBottom = 88;
  const availableWidth = Math.max(120, viewport.width - padX * 2);
  const availableHeight = Math.max(120, viewport.height - padTop - padBottom);
  const fit = Math.min(1, availableWidth / imageWidth, availableHeight / imageHeight);
  const width = imageWidth * fit;
  const height = imageHeight * fit;
  return {
    left: (viewport.width - width) / 2,
    top: padTop + (availableHeight - height) / 2,
    width,
    height,
  };
};

export const lensBoxToViewportRect = (box: LensBox, imageRect: LensImageRect) => ({
  x: imageRect.left + box.x * imageRect.width,
  y: imageRect.top + box.y * imageRect.height,
  width: box.width * imageRect.width,
  height: box.height * imageRect.height,
});

export const placeLensTag = (
  box: LensRect,
  viewport: LensViewport,
  editor: LensImageRect | undefined,
) => {
  const tag = placeLensTextbox(box, viewport, LENS_TAG_SIZE);
  if (
    !editor ||
    tag.left + LENS_TAG_SIZE.width <= editor.left ||
    tag.left >= editor.left + editor.width ||
    tag.top + LENS_TAG_SIZE.height <= editor.top ||
    tag.top >= editor.top + editor.height
  ) {
    return tag;
  }

  const above = placeLensTextbox(box, { ...viewport, height: editor.top }, LENS_TAG_SIZE);
  if (above.top + LENS_TAG_SIZE.height <= editor.top) return above;

  return { left: tag.left, top: editor.top + editor.height + 8 };
};

export const lensContextLabel = (session: LensCaptureSession): string => {
  const appName = session.appName.trim();
  const windowTitle = session.windowTitle.trim();
  const sameTitle =
    appName.length > 0 &&
    windowTitle.length > 0 &&
    appName.toLowerCase() === windowTitle.toLowerCase();
  if (appName.length === 0) return windowTitle.length > 0 ? windowTitle : "Screen capture";
  if (windowTitle.length === 0 || sameTitle) return appName;
  return `${appName} · ${windowTitle}`;
};

export const lensImageSource = (session: LensCaptureSession): string =>
  session.imageBase64.startsWith("data:")
    ? session.imageBase64
    : `data:image/png;base64,${session.imageBase64}`;
