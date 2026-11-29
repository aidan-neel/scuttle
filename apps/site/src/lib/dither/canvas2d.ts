import type { Rgb } from "@/lib/dither/color";
import { horizonTone } from "@/lib/dither/horizon";
import { thresholdAt } from "@/lib/dither/matrices";
import type { ThresholdMap } from "@/lib/dither/matrices";
import type { HorizonRenderer } from "@/lib/dither/webgl";

export const paletteIndex = (tone: number, threshold: number, size: number): number => {
  const scaled = Math.min(1, Math.max(0, tone)) * (size - 1);
  const index = Math.floor(scaled);
  return Math.min(index + (scaled - index >= threshold ? 1 : 0), size - 1);
};

export const createCanvas2DRenderer = (
  canvas: HTMLCanvasElement,
  map: ThresholdMap,
): HorizonRenderer | null => {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    return null;
  }
  let colors: readonly Rgb[] = [[0, 0, 0]];
  let image: ImageData | null = null;

  return {
    dispose: () => {
      image = null;
    },
    draw: ({ columns, rows, time, revealInstant }) => {
      if (!image || image.width !== columns || image.height !== rows) {
        image = context.createImageData(columns, rows);
      }
      const data = image.data;
      const aspect = columns / Math.max(rows, 1);
      for (let y = 0; y < rows; y += 1) {
        const v = 1 - (y + 0.5) / rows;
        for (let x = 0; x < columns; x += 1) {
          const tone = horizonTone((x + 0.5) / columns, v, aspect, time, revealInstant);
          const index = paletteIndex(tone, thresholdAt(map, x, rows - 1 - y), colors.length);
          const [r, g, b] = colors[index] ?? [0, 0, 0];
          const offset = (y * columns + x) * 4;
          data[offset] = r;
          data[offset + 1] = g;
          data[offset + 2] = b;
          data[offset + 3] = 255;
        }
      }
      context.putImageData(image, 0, 0);
    },
    kind: "canvas2d",
    setPalette: (next) => {
      colors = next;
    },
  };
};
