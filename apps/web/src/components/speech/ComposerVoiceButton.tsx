import { Microphone as MicrophoneIcon } from "@mynaui/icons-react";
import { formatKeyChordParts } from "@scuttle/shared/speech";
import { Button } from "@/components/ui/Button.tsx";
import { COMPOSER_ICON_CONTROL } from "@/components/ui/composerControl.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";

/** Starts dictation. The dictation bar takes over from there, with its own ways to end it. */
export function ComposerVoiceButton({
  composerVoice,
  disabled = false,
}: {
  readonly composerVoice: ComposerVoice;
  readonly disabled?: boolean;
}) {
  const { voice, targetId } = composerVoice;
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  const { status, settings } = snapshot;
  if (status !== null && !status.supported) return null;
  const chord = formatKeyChordParts(settings.shortcutChord, IS_MAC).join(IS_MAC ? "" : "+");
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
      disabled={disabled}
      focusableWhenDisabled
      tooltip={`Dictate · ${chord}`}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={warm}
      onFocus={warm}
      onClick={() => void controller.start("inline", targetId)}
      className={COMPOSER_ICON_CONTROL}
    >
      <Icon icon={MicrophoneIcon} />
    </Button>
  );
}
