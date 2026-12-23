import { Microphone as MicrophoneIcon } from "@mynaui/icons-react";
import { formatKeyChordParts } from "@scuttle/shared/speech";
import { Button } from "@/components/ui/Button.tsx";
import { COMPOSER_ICON_CONTROL } from "@/components/ui/composerControl.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { isActivePhase } from "@/speech/voiceModel.ts";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";

/** Starts dictation. The dictation bar takes over from there, with its own ways to end it. */
export function ComposerVoiceButton({
  composerVoice,
  disabled = false,
}: {
  readonly composerVoice: ComposerVoice;
  readonly disabled?: boolean;
}) {
  const { voice, targetId, mine } = composerVoice;
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  const { status, settings } = snapshot;
  if (status !== null && !status.supported) return null;
  const chord = formatKeyChordParts(settings.shortcutChord, IS_MAC).join(IS_MAC ? "" : "+");
  const busyElsewhere = !mine && isActivePhase(snapshot.phase);
  const warm = () => {
    if (status === null) void controller.refresh().catch(() => undefined);
  };

  return (
    <Button
      type="button"
      tabIndex={0}
      variant="ghost"
      size="icon"
      aria-label="Dictate"
      disabled={disabled || busyElsewhere}
      focusableWhenDisabled
      tooltip={busyElsewhere ? "Already dictating in another draft" : `Dictate · ${chord}`}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={warm}
      onFocus={warm}
      onClick={() => void controller.start("inline", targetId)}
      // Disabled buttons ignore the pointer, which would hide the reason this one is unavailable.
      className={cn(COMPOSER_ICON_CONTROL, busyElsewhere && "data-disabled:pointer-events-auto")}
    >
      <Icon icon={MicrophoneIcon} />
    </Button>
  );
}
