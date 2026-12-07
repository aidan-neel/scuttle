import { type BotAvatar, encodeBotAvatar } from "@scuttle/shared/botAvatar";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { BotEyes } from "@/components/ui/BotIdenticonEyes.tsx";
import {
  BOT_COLOR_SWATCHES,
  BOT_SHAPE_GEOMETRY,
  type BotShapeGeometry,
} from "@/components/ui/botIdenticonShapes.ts";
import { type BotMood, botIdlePersonality } from "@/lib/botMood.ts";
import { useBotIdleBeats } from "@/lib/botMotion.ts";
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

/** Whether the face has changed mood since it mounted, so a swap blinks the new eyes open. */
function useMoodSwapped(mood: BotMood): boolean {
  const [first] = useState(mood);
  const [swapped, setSwapped] = useState(false);
  if (!swapped && mood !== first) setSwapped(true);

  return swapped;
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

interface BotIdenticonProps {
  readonly avatar: BotAvatar;
  readonly size: BotIdenticonSize;
  readonly mood?: BotMood | undefined;
  readonly seed?: string | undefined;
  readonly label?: string | undefined;
  readonly still?: boolean | undefined;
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
  className,
}: BotIdenticonProps) {
  const shown = useCelebratedMood(mood);
  const swapped = useMoodSwapped(shown);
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
      data-swapped={swapped ? "" : undefined}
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
          <path className="bi-body" d={shape.path} fill={swatch.body} />
        </svg>
        <span className="bi-gaze absolute" style={gazeStyle(shape)}>
          <span key={shown} className="bi-eyes absolute inset-0">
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
    </span>
  );
}
