import { useReducedMotion } from "motion/react";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";
import { LEVEL_HISTORY } from "@/speech/voiceModel.ts";
import { waveformHeights } from "@/speech/voiceWaveform.ts";

const STILL_LEVELS = Array.from({ length: LEVEL_HISTORY }, () => 0.5);

/** With motion off, the bars hold one shape and only their opacity follows the voice. */
export function VoiceLevelBars({
  levels,
  bars = 12,
  className,
}: {
  readonly levels: ReadonlyArray<number>;
  readonly bars?: number;
  readonly className?: string;
}) {
  const still = useReducedMotion() === true || isSoftwareRenderer();
  const heights = waveformHeights(still ? STILL_LEVELS : levels, bars);
  const level = levels.at(-1) ?? 0;

  return (
    <span
      aria-hidden
      data-voice-waveform=""
      className={cn("flex h-4 items-center gap-[2px]", className)}
      style={still ? { opacity: 0.4 + level * 0.6 } : undefined}
    >
      {heights.map((height, index) => (
        <span
          key={index}
          className="h-full w-[2px] shrink-0 rounded-full bg-current transition-transform duration-120 ease-linear motion-reduce:transition-none"
          style={{ transform: `scaleY(${height.toFixed(3)})` }}
        />
      ))}
    </span>
  );
}
