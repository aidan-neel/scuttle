import { Check as CheckIcon, X as XIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import type { VoiceController } from "@/speech/voiceController.ts";
import { useVoiceLive } from "@/speech/voiceLiveStore.ts";
import { type ActiveVoicePhase, formatElapsed } from "@/speech/voiceModel.ts";
import { useVoicePhaseText } from "./useVoicePhaseText.ts";
import { VoiceLevelBars } from "./VoiceLevelBars.tsx";

const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

/** Dictation outside a composer, for a session whose composer is no longer on screen. */
export function VoiceInputPill({
  controller,
  phase,
}: {
  readonly controller: VoiceController;
  readonly phase: ActiveVoicePhase;
}) {
  const live = useVoiceLive(controller.live);
  const { status, microphone } = useVoicePhaseText(phase);
  const text = microphone ?? status;
  const recording = phase.kind === "recording";
  const listening = recording && !phase.switching;

  return (
    <div className="flex min-h-8 min-w-0 flex-1 items-center gap-2.5 pr-2 pl-2.5 text-label">
      {listening ? (
        <VoiceLevelBars levels={live.levels} className="shrink-0 text-fg-secondary" />
      ) : (
        <DotSpinner variant="loading" label={text} className="text-fg-muted" />
      )}
      <span
        title={live.preview || text}
        className={cn(
          "min-w-0 flex-1 truncate",
          live.preview ? "text-fg-secondary" : "text-fg-muted",
        )}
      >
        {live.preview || text}
      </span>
      {listening && (
        <span className="shrink-0 text-meta text-fg-muted tabular-nums">
          {formatElapsed(live.elapsedMs)}
        </span>
      )}
      <Button
        type="button"
        tabIndex={0}
        variant="ghost"
        size="icon-sm"
        aria-label="Cancel dictation"
        tooltip="Cancel · Esc"
        onMouseDown={keepFocus}
        onClick={() => controller.cancel()}
      >
        <Icon icon={XIcon} />
      </Button>
      {recording && (
        <Button
          type="button"
          tabIndex={0}
          variant="secondary"
          size="sm"
          aria-label="Finish dictation"
          tooltip="Done"
          onMouseDown={keepFocus}
          onClick={() => void controller.stop()}
        >
          <Icon icon={CheckIcon} />
          Done
        </Button>
      )}
    </div>
  );
}
