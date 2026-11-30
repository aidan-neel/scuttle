import { Microphone as MicrophoneIcon, Stop as StopIcon } from "@mynaui/icons-react";
import { formatKeyChordParts } from "@scuttle/shared/speech";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import { MicrophoneMenu } from "./MicrophoneMenu.tsx";

export function ComposerVoiceButton({
  composerVoice,
  disabled = false,
}: {
  readonly composerVoice: ComposerVoice;
  readonly disabled?: boolean;
}) {
  const { voice, targetId, dictating } = composerVoice;
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  const { phase, status, settings } = snapshot;
  if (status !== null && !status.supported) return null;
  const chord = formatKeyChordParts(settings.shortcutChord, IS_MAC).join(IS_MAC ? "" : "+");
  const recording = dictating && phase.kind === "recording";
  const busy = dictating && (phase.kind === "preparing" || phase.kind === "transcribing");
  const busyLabel = phase.kind === "preparing" ? "Starting microphone" : "Transcribing";
  const label = recording ? "Stop dictation" : busy ? busyLabel : "Dictate";

  return (
    <>
      <MicrophoneMenu composerVoice={composerVoice} disabled={disabled} />
      <Button
        type="button"
        variant={recording ? "destructive" : "ghost"}
        size="icon"
        aria-label={label}
        aria-pressed={recording}
        disabled={disabled || busy}
        focusableWhenDisabled
        tooltip={`${label} · ${chord}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (recording) void controller.stop();
          else void controller.start("inline", targetId);
        }}
      >
        {busy ? (
          <DotSpinner variant="loading" label={busyLabel} />
        ) : (
          <Icon icon={recording ? StopIcon : MicrophoneIcon} />
        )}
      </Button>
    </>
  );
}
