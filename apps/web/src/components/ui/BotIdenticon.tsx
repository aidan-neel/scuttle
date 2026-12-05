import { type BotAvatar, encodeBotAvatar } from "@scuttle/shared/botAvatar";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { BotEyes } from "@/components/ui/BotIdenticonEyes.tsx";
import {
  BOT_COLOR_SWATCHES,
  BOT_SHAPE_GEOMETRY,
  type BotShapeGeometry,
} from "@/components/ui/botIdenticonShapes.ts";
import { type BotMood, botIdlePersonality, CELEBRATE_MS, celebratesAfter } from "@/lib/botMood.ts";
import { useBotIdleBeats } from "@/lib/botMotion.ts";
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

const EYE_REACH = 20;

const motionStyle = (phase: number) => {
  const style: CSSProperties & Record<`--bi-${string}`, string> = {
    "--bi-phase": `${Math.round(-phase * 1000)}ms`,
  };

  return style;
};

const units = (value: number) => `${Math.round(value * 100) / 100}cqw`;

const at = (x: number, y: number): CSSProperties => ({ left: units(x), top: units(y) });

const figureStyle = ({ box }: BotShapeGeometry): CSSProperties => ({
  ...at(box.x, box.y),
  width: units(box.width),
  height: units(box.height),
});

const gazeStyle = ({ box, eyes }: BotShapeGeometry): CSSProperties => ({
  ...at(eyes[0] - box.x - EYE_REACH, eyes[1] - box.y - EYE_REACH),
  width: units(EYE_REACH * 2),
  height: units(EYE_REACH * 2),
});

const CANVAS = "absolute size-[100cqw] overflow-visible";

/**
 * Outlines a face along its own shape, so a pale face still reads on a light panel. A stroke under
 * the fill moves with the figure; a filter on the face would repaint on every frame it animates.
 */
const FACE_RING: CSSProperties = {
  stroke: "var(--color-edge-strong)",
  strokeWidth: 2,
  paintOrder: "stroke",
  vectorEffect: "non-scaling-stroke",
};

interface BotIdenticonProps {
  readonly avatar: BotAvatar;
  readonly size: BotIdenticonSize;
  readonly mood?: BotMood | undefined;
  readonly seed?: string | undefined;
  readonly label?: string | undefined;
  readonly still?: boolean | undefined;
  readonly ringed?: boolean | undefined;
  readonly className?: string | undefined;
}

const HOVER_ANCESTOR = 'a, button, [role="button"], [role="radio"], [role="option"]';
const WIGGLE_MS = 620;

export function BotIdenticon({
  avatar,
  size,
  mood = "idle",
  seed = encodeBotAvatar(avatar),
  label,
  still = false,
  ringed = false,
  className,
}: BotIdenticonProps) {
  const shown = useCelebratedMood(mood);
  const [wiggling, setWiggling] = useState(false);
  const shape = BOT_SHAPE_GEOMETRY[avatar.shape];
  const swatch = BOT_COLOR_SWATCHES[avatar.color];
  const personality = botIdlePersonality(seed);
  const ref = useRef<HTMLSpanElement>(null);
  useBotIdleBeats(ref, !still && shown === "idle");

  useEffect(() => {
    const el = ref.current;
    if (!el || shown !== "idle") {
      setWiggling(false);
      return;
    }
    const target = el.closest(HOVER_ANCESTOR) ?? el;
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
    <span
      ref={ref}
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      data-shape={avatar.shape}
      data-color={avatar.color}
      data-mood={shown}
      data-idle={personality.routine}
      data-wiggling={wiggling && shown === "idle" ? "" : undefined}
      style={motionStyle(personality.phase)}
      onAnimationEnd={(event) => {
        if (event.animationName === "bi-wiggle") setWiggling(false);
      }}
      className={cn("bot-identicon relative block shrink-0 select-none", SIZES[size], className)}
    >
      <span className="bi-figure absolute" style={figureStyle(shape)}>
        <svg
          viewBox="0 0 100 100"
          shapeRendering="geometricPrecision"
          className={CANVAS}
          style={at(-shape.box.x, -shape.box.y)}
        >
          <path
            className="bi-body"
            d={shape.path}
            fill={swatch.body}
            style={ringed ? FACE_RING : undefined}
          />
        </svg>
        <span className="bi-gaze absolute" style={gazeStyle(shape)}>
          <span className="bi-lids absolute inset-0">
            <svg
              viewBox="0 0 100 100"
              shapeRendering="geometricPrecision"
              className={CANVAS}
              style={at(EYE_REACH - shape.eyes[0], EYE_REACH - shape.eyes[1])}
            >
              <g transform={`translate(${shape.eyes[0]} ${shape.eyes[1]})`}>
                <BotEyes mood={shown} ink={swatch.eye} />
              </g>
            </svg>
          </span>
        </span>
      </span>
    </span>
  );
}
