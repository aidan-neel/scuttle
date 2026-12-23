import { Check as CheckIcon, X as XIcon } from "@mynaui/icons-react";
import type { Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { COMPOSER_ICON_CONTROL } from "@/components/ui/composerControl.ts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import type { VoiceController } from "@/speech/voiceController.ts";

const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

const TAP_AREA = "pointer-coarse:after:absolute pointer-coarse:after:-inset-2";
const TURN_IN =
  "transition-[rotate,scale,opacity] duration-200 ease-out-quint motion-reduce:transition-none";

/** Turns in from the plus it replaces, which is the same glyph an eighth of a turn away. */
export function CancelVoiceButton({ controller }: { readonly controller: VoiceController }) {
  return (
    <Button
      type="button"
      tabIndex={0}
      variant="ghost"
      size="icon"
      aria-label="Cancel dictation"
      tooltip="Cancel · Esc"
      onMouseDown={keepFocus}
      onClick={() => controller.cancel()}
      className={cn(COMPOSER_ICON_CONTROL, TAP_AREA)}
    >
      <Icon icon={XIcon} className={cn(TURN_IN, "starting:-rotate-45")} />
    </Button>
  );
}

/** Stays in place while the microphone starts and the words are written, so nothing moves. */
export function FinishVoiceButton({
  controller,
  listening,
  ref,
}: {
  readonly controller: VoiceController;
  readonly listening: boolean;
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <Button
      ref={ref}
      type="button"
      tabIndex={0}
      variant="quiet"
      size="icon"
      aria-label="Finish dictation"
      tooltip="Insert text"
      disabled={!listening}
      focusableWhenDisabled
      onMouseDown={keepFocus}
      onClick={() => void controller.stop()}
      className={cn(COMPOSER_ICON_CONTROL, TAP_AREA, "bg-(--wash) data-disabled:opacity-100")}
    >
      {listening ? (
        <Icon icon={CheckIcon} className={cn(TURN_IN, "starting:scale-75 starting:opacity-0")} />
      ) : (
        <DotSpinner variant="loading" label="" className="text-fg-secondary" />
      )}
    </Button>
  );
}
