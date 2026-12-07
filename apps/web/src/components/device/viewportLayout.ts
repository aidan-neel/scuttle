import type { AxElement } from "@/lib/device/deviceAx.ts";
import type { NormalizedPoint } from "@/lib/device/deviceInput.ts";

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The largest box of the given aspect (width / height) that fits inside `bounds`. */
export const fitAspect = (bounds: Size, aspect: number): Size => {
  if (bounds.width <= 0 || bounds.height <= 0 || aspect <= 0) return { width: 0, height: 0 };
  const width = Math.min(bounds.width, bounds.height * aspect);

  return { width: Math.floor(width), height: Math.floor(width / aspect) };
};

export const cornerRadius = (size: Size) => Math.round(Math.min(size.width, size.height) * 0.14);

/** Places the raw framebuffer inside the visible screen box, turned by `rotation` degrees. */
export const surfaceStyle = (screen: Size, rotation: number) => {
  const quarter = Math.abs(rotation) === 90;
  const width = quarter ? screen.height : screen.width;
  const height = quarter ? screen.width : screen.height;

  return {
    width,
    height,
    left: (screen.width - width) / 2,
    top: (screen.height - height) / 2,
    transform: rotation === 0 ? undefined : `rotate(${rotation}deg)`,
  };
};

export const axElementAt = (
  elements: ReadonlyArray<AxElement>,
  point: NormalizedPoint,
): AxElement | null => {
  let best: AxElement | null = null;
  for (const element of elements) {
    const inside =
      point.x >= element.x &&
      point.x <= element.x + element.width &&
      point.y >= element.y &&
      point.y <= element.y + element.height;
    if (!inside) continue;
    if (best === null || element.width * element.height < best.width * best.height) best = element;
  }

  return best;
};
