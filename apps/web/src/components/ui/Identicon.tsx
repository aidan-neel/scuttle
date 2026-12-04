import { IDENTICON_GRID, identicon } from "@scuttle/shared/identicon";
import { memo } from "react";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: { box: 16, radius: 4, classes: "size-4 rounded-[0.25rem]" },
  md: { box: 24, radius: 6, classes: "size-6 rounded-chip" },
  lg: { box: 32, radius: 8, classes: "size-8 rounded-row" },
  xl: { box: 56, radius: 14, classes: "size-14 rounded-dialog" },
} as const;

type IdenticonSize = keyof typeof SIZES;

const PATH_CACHE_MAX = 512;
const pathCache = new Map<string, string>();

const fmt = (value: number): string => String(Math.round(value * 100) / 100);

function gridPath(name: string, size: IdenticonSize): string {
  const key = `${name}\0${size}`;
  const cached = pathCache.get(key);
  if (cached !== undefined) return cached;

  const { box } = SIZES[size];
  const pad = box * 0.18;
  const cell = (box - pad * 2) / IDENTICON_GRID;
  const squares = identicon(name).cells.flatMap((row, y) =>
    row.flatMap((filled, x) =>
      filled
        ? [
            `M${fmt(pad + x * cell)} ${fmt(pad + y * cell)}h${fmt(cell)}v${fmt(cell)}h${fmt(-cell)}z`,
          ]
        : [],
    ),
  );
  const path = squares.join("");

  if (pathCache.size >= PATH_CACHE_MAX) {
    const oldest = pathCache.keys().next().value;
    if (oldest !== undefined) pathCache.delete(oldest);
  }
  pathCache.set(key, path);

  return path;
}

interface IdenticonProps {
  readonly name: string;
  readonly size: IdenticonSize;
  readonly className?: string | undefined;
}

export const Identicon = memo(function Identicon({ name, size, className }: IdenticonProps) {
  const { box, radius, classes } = SIZES[size];
  const { foreground, background } = identicon(name);

  return (
    <svg
      aria-hidden
      width={box}
      height={box}
      viewBox={`0 0 ${box} ${box}`}
      className={cn("shrink-0 select-none", classes, className)}
    >
      <rect width={box} height={box} rx={radius} fill={background} />
      <path d={gridPath(name, size)} fill={foreground} />
    </svg>
  );
});
