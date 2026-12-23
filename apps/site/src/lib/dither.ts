import { ditherLevel, litFromAbove } from "@web/components/ui/ditherPixels";

interface PixelGrid {
  readonly columns: number;
  readonly rows: number;
  readonly tones: number;
}

type ToneField = (column: number, row: number) => number;

/** One SVG path per tone, in tone order, dithering `field` (0 to `tones - 1`) onto the grid. */
export function ditherPaths({ columns, rows, tones }: PixelGrid, field: ToneField) {
  const paths = Array.from({ length: tones }, () => "");
  const toneAt = (column: number, row: number) =>
    Math.min(tones - 1, ditherLevel(column, row, field(column, row)));

  for (let row = 0; row < rows; row++) {
    let start = 0;
    for (let column = 1; column <= columns; column++) {
      const tone = toneAt(start, row);
      if (column < columns && toneAt(column, row) === tone) continue;
      const width = column - start;
      paths[tone] += `M${start} ${row}h${width}v1h-${width}z`;
      start = column;
    }
  }
  return paths;
}

const BOT_TONES = 4;

export const botDither = (cells: number) =>
  ditherPaths({ columns: cells, rows: cells, tones: BOT_TONES }, (column, row) => {
    const light = litFromAbove((column + 0.5) / cells, (row + 0.5) / cells);
    return light * (BOT_TONES - 1);
  });

export const GROUND = { columns: 400, rows: 70, tones: 4 } as const;

/** Hills that thicken towards the bottom edge. Tone 0 is the bare page. */
export const groundDither = () =>
  ditherPaths(GROUND, (column, row) => {
    const x = column - GROUND.columns / 4;
    const rise = (row / GROUND.rows) * 1.25 - 0.32;
    const hills =
      (valueNoise(x / 34, 3.7) - 0.5) * 0.55 + (valueNoise(x / 13, row / 11) - 0.5) * 0.35;
    return Math.max(0, (rise + hills) * 2.6);
  });

function valueNoise(x: number, y: number) {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const across = smoothStep(x - left);
  const down = smoothStep(y - top);

  const upper = mix(scatter(left, top), scatter(left + 1, top), across);
  const lower = mix(scatter(left, top + 1), scatter(left + 1, top + 1), across);
  return mix(upper, lower, down);
}

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

const smoothStep = (amount: number) => amount * amount * (3 - 2 * amount);

const scatter = (x: number, y: number) => {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
};
