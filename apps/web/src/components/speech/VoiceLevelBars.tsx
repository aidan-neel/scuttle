import { LEVEL_HISTORY } from "@/speech/voiceModel.ts";
import { cn } from "@/lib/utils";

export function VoiceLevelBars({
  levels,
  bars = 12,
  className,
}: {
  readonly levels: ReadonlyArray<number>;
  readonly bars?: number;
  readonly className?: string;
}) {
  const recent = levels.slice(-Math.min(bars, LEVEL_HISTORY));
  const padded = [...Array.from({ length: bars - recent.length }, () => 0), ...recent];
  return (
    <span aria-hidden className={cn("flex h-4 items-center gap-[2px]", className)}>
      {padded.map((level, index) => (
        <span
          key={index}
          className="w-[2px] rounded-full bg-current transition-[height] duration-100 ease-out"
          style={{ height: `${Math.round(18 + level * 82)}%`, opacity: 0.35 + level * 0.65 }}
        />
      ))}
    </span>
  );
}
