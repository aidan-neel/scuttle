import { cn } from "@/lib/utils";
import { useVoiceLive, type VoiceLiveStore } from "@/speech/voiceLiveStore.ts";
import { formatElapsed } from "@/speech/voiceModel.ts";
import { VoiceLevelBars } from "./VoiceLevelBars.tsx";

/** How loud the voice is and how long it has been listening. */
export function VoiceMeter({
  live,
  title,
  waveformClassName,
}: {
  readonly live: VoiceLiveStore;
  readonly title: string | undefined;
  readonly waveformClassName?: string;
}) {
  const { levels, elapsedMs } = useVoiceLive(live);

  return (
    <span title={title} className="flex shrink-0 items-center gap-2 text-label">
      <VoiceLevelBars levels={levels} className={cn("text-fg-secondary", waveformClassName)} />
      <span className="min-w-[1.875rem] text-right text-fg-muted tabular-nums">
        {formatElapsed(elapsedMs)}
      </span>
    </span>
  );
}
