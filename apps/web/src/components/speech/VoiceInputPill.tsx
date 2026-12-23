import type { VoiceController } from "@/speech/voiceController.ts";
import { useVoicePreview } from "@/speech/voiceLiveStore.ts";
import type { ActiveVoicePhase } from "@/speech/voiceModel.ts";
import { cn } from "@/lib/utils";
import { useVoicePhaseText } from "./useVoicePhaseText.ts";
import { CancelVoiceButton, FinishVoiceButton } from "./VoiceActions.tsx";
import { VoiceMeter } from "./VoiceMeter.tsx";

/** Dictation outside a composer, for a session whose composer is no longer on screen. */
export function VoiceInputPill({
  controller,
  phase,
}: {
  readonly controller: VoiceController;
  readonly phase: ActiveVoicePhase;
}) {
  const words = useVoicePreview(controller.live);
  const { status, microphone } = useVoicePhaseText(phase);
  const listening = phase.kind === "recording" && !phase.switching;

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 text-label">
      <CancelVoiceButton controller={controller} />
      <span className={cn("min-w-0 flex-1 truncate pl-1", words ? "text-fg" : "text-fg-secondary")}>
        {words && listening ? words : status}
      </span>
      {listening && (
        <span className="pr-1.5 pl-3">
          <VoiceMeter live={controller.live} title={microphone ?? undefined} />
        </span>
      )}
      <FinishVoiceButton controller={controller} listening={listening} />
    </div>
  );
}
