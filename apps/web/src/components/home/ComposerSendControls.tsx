import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils";
import { SendArrowIcon } from "./SendArrowIcon.tsx";

export const COMPOSER_ACTION_SIZE = "size-[1.875rem]";

const TILE = cn(
  COMPOSER_ACTION_SIZE,
  "rounded-control pointer-coarse:after:absolute pointer-coarse:after:-inset-2",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-input focus-visible:outline-solid focus-visible:[--shadow-focus:0_0_transparent]",
);

const GLASS = "bg-(--wash) [--button-shadow:inset_0_0_0_1px_var(--color-edge)]";

export const STOP_SLOT_HOLD_MS = 400;

function ComposerSendButton({
  label,
  ready,
  disabled,
}: {
  readonly label: string;
  readonly ready: boolean;
  readonly disabled: boolean;
}) {
  return (
    <Button
      type="submit"
      variant={ready ? "primary" : "quiet"}
      size="icon"
      aria-label={label}
      disabled={disabled}
      data-send-state={ready ? "ready" : "empty"}
      className={cn(
        TILE,
        ready
          ? "active:scale-[0.97] disabled:opacity-50 data-disabled:opacity-50"
          : [GLASS, "text-fg-muted disabled:opacity-100 data-disabled:opacity-100"],
      )}
    >
      <SendArrowIcon />
    </Button>
  );
}

const StopGlyph = () => (
  <span aria-hidden data-stop-glyph="" className="size-2.5 rounded-[0.1875rem] bg-current" />
);

function ComposerStopButton({ onStop }: { readonly onStop: () => void }) {
  return (
    <Button
      type="button"
      variant="quiet"
      size="icon"
      aria-label="Stop running turn"
      onClick={onStop}
      className={cn(
        TILE,
        GLASS,
        "text-danger hover:bg-danger/14 hover:[--button-shadow:inset_0_0_0_1px_color-mix(in_oklch,var(--color-danger)_36%,transparent)] active:scale-[0.97] active:bg-danger/20",
      )}
    >
      <StopGlyph />
    </Button>
  );
}

function useStopSlotHold(showStop: boolean): boolean {
  const [previous, setPrevious] = useState(showStop);
  const [holding, setHolding] = useState(false);
  if (previous !== showStop) {
    setPrevious(showStop);
    setHolding(previous);
  }

  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => setHolding(false), STOP_SLOT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [holding]);

  return holding;
}

/** While a turn runs with nothing typed, the send slot becomes Stop; a draft turns it back into Send. */
export function ComposerPrimaryAction({
  label,
  ready,
  disabled,
  onStop,
}: {
  readonly label: string;
  readonly ready: boolean;
  readonly disabled: boolean;
  readonly onStop: (() => void) | undefined;
}) {
  if (onStop !== undefined && !ready) return <ComposerStopButton onStop={onStop} />;
  return <ComposerSendButton label={label} ready={ready} disabled={disabled} />;
}

export function ComposerStopSlot({ onStop }: { readonly onStop: (() => void) | undefined }) {
  const holding = useStopSlotHold(onStop !== undefined);
  if (onStop !== undefined) return <ComposerStopButton onStop={onStop} />;
  if (!holding) return null;

  return (
    <span
      aria-hidden
      data-stop-slot-hold=""
      className={cn(
        COMPOSER_ACTION_SIZE,
        GLASS,
        "pointer-events-none flex shrink-0 items-center justify-center rounded-control text-danger shadow-(--button-shadow) motion-safe:animate-stop-release motion-reduce:invisible",
      )}
    >
      <StopGlyph />
    </span>
  );
}
