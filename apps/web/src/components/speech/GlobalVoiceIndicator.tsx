import { Microphone as MicrophoneIcon } from "@mynaui/icons-react";
import { Icon } from "@/components/ui/Icon.tsx";
import { useVoice } from "@/speech/VoiceContext.tsx";
import { VoiceInputPill } from "./VoiceInputPill.tsx";

export function GlobalVoiceIndicator() {
  const voice = useVoice();
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  const { phase, notice } = snapshot;
  const orphaned = phase.kind !== "idle" && !controller.hasTarget(phase.targetId);
  if (!orphaned && notice === null) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-40 flex justify-center px-4">
      <div className="pointer-events-auto flex max-w-[min(28rem,100%)] min-w-64 items-center rounded-row bg-menu py-1 pl-3 shadow-menu">
        <Icon icon={MicrophoneIcon} className="size-3.5 shrink-0 text-fg-muted" />
        {orphaned ? (
          <VoiceInputPill
            controller={controller}
            phase={phase}
            className="min-w-0 flex-1 pr-2 pl-2.5"
          />
        ) : (
          <span
            role="status"
            className="min-h-8 flex-1 truncate py-2 pr-3 pl-2.5 text-label text-fg-secondary"
          >
            {notice}
          </span>
        )}
      </div>
    </div>
  );
}
