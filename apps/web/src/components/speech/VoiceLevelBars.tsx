import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";
import { LEVEL_HISTORY } from "@/speech/voiceModel.ts";
import { createWaveformMotion, WAVEFORM_REST, waveformHeights } from "@/speech/voiceWaveform.ts";

const BARS = 14;
const STILL_HEIGHTS = waveformHeights(
  Array.from({ length: LEVEL_HISTORY }, () => 0.5),
  BARS,
);
const RESTING_HEIGHTS = Array.from({ length: BARS }, () => WAVEFORM_REST);

const scale = (height: number) => `scaleY(${height.toFixed(3)})`;

/** With motion off, the bars hold one shape and only their opacity follows the voice. */
export function VoiceLevelBars({
  levels,
  className,
}: {
  readonly levels: ReadonlyArray<number>;
  readonly className?: string;
}) {
  const reduced = useReducedMotion() === true;
  const still = useSoftwareRenderer() || reduced;
  const barsRef = useRef<HTMLSpanElement>(null);
  const motionRef = useRef<ReturnType<typeof createWaveformMotion> | null>(null);

  useEffect(() => {
    if (still) return;
    const motion = createWaveformMotion(BARS, (heights) => {
      for (const [index, bar] of [...(barsRef.current?.children ?? [])].entries()) {
        if (bar instanceof HTMLElement) bar.style.transform = scale(heights[index] ?? 0);
      }
    });
    motionRef.current = motion;
    return () => {
      motion.stop();
      motionRef.current = null;
    };
  }, [still]);

  useEffect(() => motionRef.current?.follow(levels), [levels]);

  return (
    <span
      ref={barsRef}
      aria-hidden
      data-voice-waveform=""
      className={cn("flex h-4 shrink-0 items-center gap-[2px]", className)}
      style={still ? { opacity: 0.4 + (levels.at(-1) ?? 0) * 0.6 } : undefined}
    >
      {(still ? STILL_HEIGHTS : RESTING_HEIGHTS).map((height, index) => (
        <span
          key={index}
          className="h-full w-[2px] rounded-full bg-current"
          style={{ transform: scale(height) }}
        />
      ))}
    </span>
  );
}
