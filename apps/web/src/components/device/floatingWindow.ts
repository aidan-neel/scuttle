export interface WindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const FLOAT_MIN = { width: 280, height: 420 } as const;
const MARGIN = 12;

export const clampWindow = (
  rect: WindowRect,
  bounds: { readonly width: number; readonly height: number },
): WindowRect => {
  const maxWidth = Math.max(FLOAT_MIN.width, bounds.width - MARGIN * 2);
  const maxHeight = Math.max(FLOAT_MIN.height, bounds.height - MARGIN * 2);
  const width = Math.min(maxWidth, Math.max(FLOAT_MIN.width, rect.width));
  const height = Math.min(maxHeight, Math.max(FLOAT_MIN.height, rect.height));
  const x = Math.min(Math.max(MARGIN, rect.x), Math.max(MARGIN, bounds.width - width - MARGIN));
  const y = Math.min(Math.max(MARGIN, rect.y), Math.max(MARGIN, bounds.height - height - MARGIN));

  return { x, y, width, height };
};

export const sameRect = (a: WindowRect, b: WindowRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Opens near the top-right corner, where the docked panel was. */
export const initialWindow = (bounds: { readonly width: number; readonly height: number }) =>
  clampWindow(
    { x: bounds.width - 360 - MARGIN * 2, y: MARGIN * 2, width: 360, height: 640 },
    bounds,
  );
