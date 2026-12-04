import { type BotAvatar, encodeBotAvatar } from "@scuttle/shared/botAvatar";
import { type CSSProperties, useEffect, useState } from "react";
import { BotEyes } from "@/components/ui/BotIdenticonEyes.tsx";
import { BOT_COLOR_SWATCHES, BOT_SHAPE_GEOMETRY } from "@/components/ui/botIdenticonShapes.ts";
import {
  type BotIdlePersonality,
  type BotMood,
  botIdlePersonality,
  CELEBRATE_MS,
  celebratesAfter,
} from "@/lib/botMood.ts";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: "size-4",
  md: "size-6",
  lg: "size-8",
  xl: "size-16",
  hero: "size-24",
} as const;

export type BotIdenticonSize = keyof typeof SIZES;

function useCelebratedMood(mood: BotMood): BotMood {
  const [previous, setPrevious] = useState(mood);
  const [celebrating, setCelebrating] = useState(false);

  if (previous !== mood) {
    setPrevious(mood);
    setCelebrating(celebratesAfter(previous, mood));
  }

  useEffect(() => {
    if (!celebrating) return;
    const timer = setTimeout(() => setCelebrating(false), CELEBRATE_MS);
    return () => clearTimeout(timer);
  }, [celebrating]);

  return celebrating ? "happy" : mood;
}

const motionStyle = ({ cycleMs, blinkMs, phase }: BotIdlePersonality) => {
  const style: CSSProperties & Record<`--bi-${string}`, string> = {
    "--bi-cycle": `${cycleMs}ms`,
    "--bi-blink": `${blinkMs}ms`,
    "--bi-delay": `${Math.round(-phase * cycleMs)}ms`,
    "--bi-blink-delay": `${Math.round(-phase * blinkMs)}ms`,
    "--bi-phase": `${Math.round(-phase * 1000)}ms`,
  };

  return style;
};

interface BotIdenticonProps {
  readonly avatar: BotAvatar;
  readonly size: BotIdenticonSize;
  readonly mood?: BotMood | undefined;
  readonly seed?: string | undefined;
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}

export function BotIdenticon({
  avatar,
  size,
  mood = "idle",
  seed = encodeBotAvatar(avatar),
  label,
  className,
}: BotIdenticonProps) {
  const shown = useCelebratedMood(mood);
  const shape = BOT_SHAPE_GEOMETRY[avatar.shape];
  const swatch = BOT_COLOR_SWATCHES[avatar.color];
  const personality = botIdlePersonality(seed);

  return (
    <svg
      viewBox="0 0 100 100"
      shapeRendering="geometricPrecision"
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      data-shape={avatar.shape}
      data-color={avatar.color}
      data-mood={shown}
      data-idle={personality.routine}
      style={motionStyle(personality)}
      className={cn("bot-identicon shrink-0 overflow-visible select-none", SIZES[size], className)}
    >
      <g className="bi-figure">
        <path className="bi-body" d={shape.path} fill={swatch.body} />
        <g transform={`translate(${shape.eyes[0]} ${shape.eyes[1]})`}>
          <g className="bi-gaze">
            <g className="bi-lids">
              <BotEyes mood={shown} ink={swatch.eye} />
            </g>
          </g>
        </g>
      </g>
    </svg>
  );
}
