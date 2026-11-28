import {
  DEFAULT_IDENTICON_STYLE,
  IDENTICON_GRID,
  IDENTICON_STYLE_IDS,
  IDENTICON_STYLE_LABELS,
  type IdenticonStyle,
  identicon,
} from "@scuttle/shared/identicon";
import { memo } from "react";
import type { PickerOption } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: { box: 16, radius: 4, classes: "size-4 rounded-[0.25rem]" },
  md: { box: 24, radius: 6, classes: "size-6 rounded-chip" },
  lg: { box: 32, radius: 8, classes: "size-8 rounded-row" },
  xl: { box: 56, radius: 14, classes: "size-14 rounded-dialog" },
} as const;

type IdenticonSize = keyof typeof SIZES;

const SVG_CACHE_MAX = 512;

type SvgSpec =
  | {
      readonly kind: "paths";
      readonly background: string;
      readonly foreground: string;
      readonly primaryPath: string;
      readonly accentPath?: string;
    }
  | {
      readonly kind: "rings";
      readonly background: string;
      readonly foreground: string;
      readonly ringPath: string;
      readonly corePath: string;
      readonly strokeWidth: number;
    }
  | {
      readonly kind: "stroke-face";
      readonly background: string;
      readonly foreground: string;
      readonly strokePath: string;
      readonly fillPath: string;
      readonly strokeWidth: number;
    }
  | {
      readonly kind: "initials";
      readonly background: string;
      readonly foreground: string;
      readonly label: string;
    };

const svgSpecCache = new Map<string, SvgSpec>();

const fmt = (value: number): string => String(Math.round(value * 100) / 100);

const rectPath = (x: number, y: number, w: number, h: number): string =>
  `M${fmt(x)} ${fmt(y)}h${fmt(w)}v${fmt(h)}h${fmt(-w)}z`;

const circlePath = (cx: number, cy: number, r: number): string =>
  `M${fmt(cx - r)} ${fmt(cy)}a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(r * 2)} 0a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(-r * 2)} 0`;

const hashName = (name: string): number => {
  let h = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const extractInitials = (name: string): string => {
  const words = name
    .trim()
    .split(/[\s_-]+/)
    .filter((part) => part.length > 0);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  }
  const compact = name.replace(/[^a-zA-Z0-9]/g, "");
  return (compact.slice(0, 2) || name.slice(0, 2) || "?").toUpperCase();
};

const gridPath = (cells: ReadonlyArray<ReadonlyArray<boolean>>, box: number): string => {
  const pad = box * 0.18;
  const cell = (box - pad * 2) / IDENTICON_GRID;
  let path = "";
  for (let y = 0; y < cells.length; y += 1) {
    const row = cells[y];
    if (row === undefined) continue;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x]) {
        path += rectPath(pad + x * cell, pad + y * cell, cell, cell);
      }
    }
  }
  return path;
};

const buildSvgSpec = (name: string, style: IdenticonStyle, size: IdenticonSize): SvgSpec => {
  const { box } = SIZES[size];
  const { foreground, background, cells } = identicon(name);
  const hash = hashName(name);
  const half = box / 2;

  switch (style) {
    case "identicon":
      return {
        kind: "paths",
        background,
        foreground,
        primaryPath: gridPath(cells, box),
      };
    case "shapes": {
      const r = box * 0.2;
      const offset = box * 0.16;
      const primary =
        hash % 2 === 0
          ? `M${fmt(half)} ${fmt(box * 0.18)}L${fmt(box * 0.82)} ${fmt(half)}L${fmt(half)} ${fmt(box * 0.82)}L${fmt(box * 0.18)} ${fmt(half)}z`
          : circlePath(half - offset * 0.5, half - offset * 0.3, r);
      const accent = circlePath(half + offset * 0.65, half + offset * 0.5, r * 0.85);
      return { kind: "paths", background, foreground, primaryPath: primary, accentPath: accent };
    }
    case "rings": {
      const outer = box * 0.34;
      const inner = box * 0.2;
      const ringPath = `${circlePath(half, half, outer)}${hash % 2 === 0 ? circlePath(half, half, inner) : ""}`;
      const corePath = circlePath(half, half, box * 0.08);
      return {
        kind: "rings",
        background,
        foreground,
        ringPath,
        corePath,
        strokeWidth: Math.max(1.25, box * 0.075),
      };
    }
    case "glass": {
      const pad = box * 0.16;
      const far = box - pad;
      const primaryPath = `M${fmt(pad)} ${fmt(pad)}L${fmt(far)} ${fmt(pad)}L${fmt(pad)} ${fmt(far)}z`;
      const accentPath =
        hash % 2 === 0
          ? `M${fmt(far)} ${fmt(pad)}L${fmt(far)} ${fmt(far)}L${fmt(pad)} ${fmt(far)}z`
          : `M${fmt(half)} ${fmt(pad)}L${fmt(far)} ${fmt(half)}L${fmt(half)} ${fmt(far)}L${fmt(pad)} ${fmt(half)}z`;
      return { kind: "paths", background, foreground, primaryPath, accentPath };
    }
    case "bottts-neutral": {
      const visorW = box * 0.64;
      const visorH = box * 0.28;
      const visorX = (box - visorW) / 2;
      const visorY = box * 0.36;
      const eyeR = box * 0.07;
      const mouthW = box * 0.36;
      const primaryPath =
        rectPath(visorX, visorY, visorW, visorH * 0.32) +
        circlePath(half - box * 0.15, visorY + visorH * 0.72, eyeR) +
        circlePath(half + box * 0.15, visorY + visorH * 0.72, eyeR) +
        rectPath((box - mouthW) / 2, box * 0.72, mouthW, box * 0.08);
      return { kind: "paths", background, foreground, primaryPath };
    }
    case "thumbs": {
      const head = circlePath(half, box * 0.38, box * 0.18);
      const body = rectPath(box * 0.28, box * 0.58, box * 0.44, box * 0.26);
      const primaryPath =
        head +
        body +
        (hash % 2 === 0
          ? circlePath(box * 0.24, box * 0.44, box * 0.07)
          : circlePath(box * 0.76, box * 0.44, box * 0.07));
      return { kind: "paths", background, foreground, primaryPath };
    }
    case "pixel-art-neutral": {
      const pad = box * 0.2;
      const step = (box - pad * 2) / 4;
      let path = "";
      for (let y = 0; y < 4; y += 1) {
        for (let x = 0; x < 2; x += 1) {
          if (((hash >> (y * 2 + x)) & 1) === 1 || (y === 1 && x === 1)) {
            path += rectPath(pad + x * step, pad + y * step, step, step);
            path += rectPath(pad + (3 - x) * step, pad + y * step, step, step);
          }
        }
      }
      return {
        kind: "paths",
        background,
        foreground,
        primaryPath: path || gridPath(cells, box),
      };
    }
    case "notionists-neutral": {
      const eyeY = box * 0.4;
      const eyeR = box * 0.055;
      const fillPath = circlePath(box * 0.36, eyeY, eyeR) + circlePath(box * 0.64, eyeY, eyeR);
      const strokePath =
        hash % 2 === 0
          ? `M${fmt(box * 0.32)} ${fmt(box * 0.64)}Q${fmt(half)} ${fmt(box * 0.76)} ${fmt(box * 0.68)} ${fmt(box * 0.64)}M${fmt(half)} ${fmt(box * 0.42)}L${fmt(half)} ${fmt(box * 0.54)}`
          : `M${fmt(box * 0.34)} ${fmt(box * 0.66)}L${fmt(box * 0.66)} ${fmt(box * 0.66)}M${fmt(box * 0.28)} ${fmt(box * 0.28)}L${fmt(box * 0.42)} ${fmt(box * 0.26)}`;
      return {
        kind: "stroke-face",
        background,
        foreground,
        strokePath,
        fillPath,
        strokeWidth: Math.max(1.25, box * 0.07),
      };
    }
    case "fun-emoji": {
      const eyeY = box * 0.38;
      const eyeR = box * 0.065;
      const fillPath = circlePath(box * 0.35, eyeY, eyeR) + circlePath(box * 0.65, eyeY, eyeR);
      const mouthY = box * 0.6;
      const mouthCurve = hash % 2 === 0 ? box * 0.78 : box * 0.72;
      const strokePath = `M${fmt(box * 0.3)} ${fmt(mouthY)}Q${fmt(half)} ${fmt(mouthCurve)} ${fmt(box * 0.7)} ${fmt(mouthY)}`;
      return {
        kind: "stroke-face",
        background,
        foreground,
        strokePath,
        fillPath,
        strokeWidth: Math.max(1.3, box * 0.08),
      };
    }
    case "initials":
      return {
        kind: "initials",
        background,
        foreground,
        label: extractInitials(name),
      };
  }
};

const getSvgSpec = (name: string, style: IdenticonStyle, size: IdenticonSize): SvgSpec => {
  const key = `${name}\0${style}\0${size}`;
  const cached = svgSpecCache.get(key);
  if (cached !== undefined) return cached;
  const spec = buildSvgSpec(name, style, size);
  if (svgSpecCache.size >= SVG_CACHE_MAX) {
    const oldest = svgSpecCache.keys().next().value;
    if (oldest !== undefined) svgSpecCache.delete(oldest);
  }
  svgSpecCache.set(key, spec);
  return spec;
};

interface IdenticonProps {
  name: string;
  size: IdenticonSize;
  style?: IdenticonStyle | undefined;
  className?: string;
}

export const Identicon = memo(function Identicon({
  name,
  size,
  style = DEFAULT_IDENTICON_STYLE,
  className,
}: IdenticonProps) {
  const { box, radius, classes } = SIZES[size];
  const spec = getSvgSpec(name, style, size);

  return (
    <svg
      aria-hidden
      width={box}
      height={box}
      viewBox={`0 0 ${box} ${box}`}
      className={cn("shrink-0 select-none", classes, className)}
    >
      <rect width={box} height={box} rx={radius} fill={spec.background} />
      {spec.kind === "paths" && (
        <>
          <path d={spec.primaryPath} fill={spec.foreground} />
          {spec.accentPath !== undefined && (
            <path d={spec.accentPath} fill={spec.foreground} fillOpacity={0.4} />
          )}
        </>
      )}
      {spec.kind === "rings" && (
        <>
          <path
            d={spec.ringPath}
            fill="none"
            stroke={spec.foreground}
            strokeWidth={spec.strokeWidth}
          />
          <path d={spec.corePath} fill={spec.foreground} />
        </>
      )}
      {spec.kind === "stroke-face" && (
        <>
          <path
            d={spec.strokePath}
            fill="none"
            stroke={spec.foreground}
            strokeWidth={spec.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d={spec.fillPath} fill={spec.foreground} />
        </>
      )}
      {spec.kind === "initials" && (
        <text
          x={box / 2}
          y={box / 2}
          fill={spec.foreground}
          fontSize={Math.round(box * 0.42)}
          fontWeight={600}
          textAnchor="middle"
          dominantBaseline="central"
        >
          {spec.label}
        </text>
      )}
    </svg>
  );
});

export function identiconStyleOptions(seed: string): ReadonlyArray<PickerOption<IdenticonStyle>> {
  return IDENTICON_STYLE_IDS.map((styleId) => ({
    value: styleId,
    label: IDENTICON_STYLE_LABELS[styleId],
    icon: <Identicon name={seed} style={styleId} size="sm" className="size-3.5" />,
  }));
}
