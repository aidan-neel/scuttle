import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { useEffect, useRef, useState } from "react";
import { BotEyes } from "@/components/ui/BotIdenticonEyes.tsx";
import { BOT_COLOR_SWATCHES, BOT_SHAPE_GEOMETRY } from "@/components/ui/botIdenticonShapes.ts";
import { type BotMood, CELEBRATE_MS, celebratesAfter } from "@/lib/botMood.ts";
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

interface BotIdenticonProps {
  readonly avatar: BotAvatar;
  readonly size: BotIdenticonSize;
  readonly mood?: BotMood | undefined;
  readonly lively?: boolean | undefined;
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}

const HOVER_ANCESTOR = 'a, button, [role="button"], [role="radio"], [role="option"]';
const WIGGLE_MS = 620;

export function BotIdenticon({
  avatar,
  size,
  mood = "idle",
  lively = false,
  label,
  className,
}: BotIdenticonProps) {
  const shown = useCelebratedMood(mood);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [wiggling, setWiggling] = useState(false);
  const shape = BOT_SHAPE_GEOMETRY[avatar.shape];
  const swatch = BOT_COLOR_SWATCHES[avatar.color];

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || shown !== "idle") {
      setWiggling(false);
      return;
    }
    const target = svg.closest(HOVER_ANCESTOR) ?? svg;
    const onEnter = () => setWiggling(true);
    target.addEventListener("pointerenter", onEnter);
    return () => target.removeEventListener("pointerenter", onEnter);
  }, [shown]);

  useEffect(() => {
    if (!wiggling) return;
    const timer = setTimeout(() => setWiggling(false), WIGGLE_MS);
    return () => clearTimeout(timer);
  }, [wiggling]);

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 100 100"
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      data-shape={avatar.shape}
      data-color={avatar.color}
      data-mood={shown}
      data-lively={lively ? "" : undefined}
      data-wiggling={wiggling && shown === "idle" ? "" : undefined}
      onAnimationEnd={(event) => {
        if (event.animationName === "bi-wiggle") setWiggling(false);
      }}
      className={cn("bot-identicon shrink-0 overflow-visible select-none", SIZES[size], className)}
    >
      <g className="bi-figure">
        <path className="bi-body" d={shape.path} fill={swatch.body} />
        <g transform={`translate(${shape.eyes[0]} ${shape.eyes[1]})`}>
          <g className="bi-gaze">
            <BotEyes mood={shown} ink={swatch.eye} />
          </g>
        </g>
      </g>
    </svg>
  );
}
