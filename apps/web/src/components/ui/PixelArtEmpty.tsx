import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";
import { BOT_DITHER_PALETTES, ditherLevel, litFromAbove } from "./ditherPixels.ts";

export type PixelSymbol = ReadonlyArray<string>;

export const PIXEL_MERGE_SYMBOL: PixelSymbol = [
  ".###.....###.",
  "##.##...##.##",
  "#...#...#...#",
  "##.##...##.##",
  ".###.....###.",
  "..#.......#..",
  "..##.....##..",
  "...###.###...",
  ".....###.....",
  "....##.##....",
  "....#...#....",
  "....##.##....",
  ".....###.....",
];

export const PIXEL_OPEN_SYMBOL: PixelSymbol = [
  "....#####....",
  "..###...###..",
  ".##.......##.",
  ".#.........#.",
  "##....#....##",
  "#....###....#",
  "#...#####...#",
  "#....###....#",
  "##....#....##",
  ".#.........#.",
  ".##.......##.",
  "..###...###..",
  "....#####....",
];

export const PIXEL_AUTOMATION_SYMBOL: PixelSymbol = [
  "....#####....",
  "..###...###..",
  ".##.......##.",
  ".#....#....#.",
  "##....#....##",
  "#.....#.....#",
  "#.....##....#",
  "#......##...#",
  "##......#..##",
  ".#.........#.",
  ".##.......##.",
  "..###...###..",
  "....#####....",
];

const DOT = 2;
const GAP = 1;

export function PixelArtBoard({
  symbol,
  tone = "blue",
  columns = 45,
  rows = 19,
  pitch = 8,
  className,
}: {
  readonly symbol: PixelSymbol;
  readonly tone?: "blue" | "stone";
  readonly columns?: number;
  readonly rows?: number;
  readonly pitch?: number;
  readonly className?: string;
}) {
  const stops = tone === "blue" ? BOT_DITHER_PALETTES.blue.stops : BOT_DITHER_PALETTES.gray.stops;
  const width = symbol[0]?.length ?? 0;
  const left = (columns - width) / 2;
  const top = (rows - symbol.length) / 2;
  const size = symbol.length;

  const inset = (pitch - GAP - DOT) / 2;
  const dots: string[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const near = x >= left - 1 && x <= left + width && y >= top - 1 && y <= top + symbol.length;
      if (near) continue;
      const fromMiddleX = Math.abs(x - (columns - 1) / 2);
      const fromMiddleY = Math.abs(y - (rows - 1) / 2);
      const reach = Math.hypot(fromMiddleX / (columns / 2), fromMiddleY / (rows / 2));
      if (ditherLevel(Math.round(fromMiddleX), Math.round(fromMiddleY), 1.75 * (1 - reach)) < 1) {
        continue;
      }
      dots.push(`M${x * pitch + inset} ${y * pitch + inset}h${DOT}v${DOT}h-${DOT}z`);
    }
  }

  const cells: Array<{ readonly x: number; readonly y: number; readonly color: string }> = [];
  symbol.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== "#") continue;
      const index = ditherLevel(
        x,
        y,
        litFromAbove((x + 0.5) / size, (y + 0.5) / size) * (stops.length - 1),
      );
      const color = stops[Math.min(stops.length - 1, index)] ?? stops[0];
      cells.push({ x, y, color });
    }
  });

  return (
    <svg
      aria-hidden="true"
      className={cn("max-w-full shrink-0", className)}
      height={rows * pitch}
      shapeRendering="crispEdges"
      viewBox={`0 0 ${columns * pitch} ${rows * pitch}`}
      width={columns * pitch}
    >
      <path className="fill-fg/14" d={dots.join("")} />
      {cells.map(({ x, y, color }) => (
        <rect
          key={`${x}-${y}`}
          fill={color}
          height={pitch - GAP}
          width={pitch - GAP}
          x={(left + x) * pitch}
          y={(top + y) * pitch}
        />
      ))}
    </svg>
  );
}

export function PixelArtEmptyState({
  art,
  title,
  description,
  children,
}: {
  readonly art: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      {art}
      <h2 className="mt-5 text-[1.25rem] leading-7 font-medium tracking-[-0.014em] text-balance text-fg">
        {title}
      </h2>
      {description !== undefined && description !== "" && (
        <p className="mt-1 max-w-[25rem] text-label text-balance text-fg-secondary">
          {description}
        </p>
      )}
      {children !== undefined && <div className="mt-6 flex items-center gap-2">{children}</div>}
    </div>
  );
}
