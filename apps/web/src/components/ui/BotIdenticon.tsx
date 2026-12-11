import type { BotAvatar } from "@scuttle/shared/botAvatar";
import type { CSSProperties } from "react";
import { BotEyes } from "@/components/ui/BotIdenticonEyes.tsx";
import {
  BOT_COLOR_SWATCHES,
  BOT_SHAPE_GEOMETRY,
  type BotShapeGeometry,
} from "@/components/ui/botIdenticonShapes.ts";
import type { BotMood } from "@/lib/botMood.ts";
import { useCelebratedMood } from "@/lib/useBotMood.ts";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: "size-4",
  row: "size-5",
  rail: "size-[1.375rem]",
  md: "size-6",
  lg: "size-8",
  xl: "size-16",
  hero: "size-24",
} as const;

export type BotIdenticonSize = keyof typeof SIZES;

const units = (value: number) => `${Math.round(value * 100) / 100}cqw`;

const at = (x: number, y: number): CSSProperties => ({ left: units(x), top: units(y) });

const figureStyle = ({ box }: BotShapeGeometry): CSSProperties => ({
  ...at(box.x, box.y),
  width: units(box.width),
  height: units(box.height),
});

const CANVAS = "absolute size-[100cqw] overflow-visible";

interface BotIdenticonProps {
  readonly avatar: BotAvatar;
  readonly size: BotIdenticonSize;
  readonly mood?: BotMood | undefined;
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}

export function BotIdenticon({ avatar, size, mood = "idle", label, className }: BotIdenticonProps) {
  const shown = useCelebratedMood(mood);
  const shape = BOT_SHAPE_GEOMETRY[avatar.shape];
  const swatch = BOT_COLOR_SWATCHES[avatar.color];

  return (
    <span
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      data-shape={avatar.shape}
      data-color={avatar.color}
      data-mood={shown}
      className={cn("bot-identicon relative block shrink-0 select-none", SIZES[size], className)}
    >
      <span className="bi-figure absolute" style={figureStyle(shape)}>
        <svg
          viewBox="0 0 100 100"
          shapeRendering="geometricPrecision"
          className={CANVAS}
          style={at(-shape.box.x, -shape.box.y)}
        >
          <path className="bi-body" d={shape.path} fill={swatch.body} />
          <g transform={`translate(${shape.eyes[0]} ${shape.eyes[1]})`}>
            <BotEyes mood={shown} ink={swatch.eye} />
          </g>
        </svg>
      </span>
    </span>
  );
}
