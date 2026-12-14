import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { spring } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { SendArrowIcon } from "./SendArrowIcon.tsx";

export const COMPOSER_ACTION_SIZE = "size-[1.875rem]";

const TILE = cn(
  COMPOSER_ACTION_SIZE,
  "rounded-control pointer-coarse:after:absolute pointer-coarse:after:-inset-2",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-input focus-visible:outline-solid focus-visible:[--shadow-focus:0_0_transparent]",
);

const GLASS = "bg-(--wash) [--button-shadow:inset_0_0_0_1px_var(--color-edge)]";

const STOP_TONE = cn(
  GLASS,
  "text-danger hover:bg-danger/14 hover:[--button-shadow:inset_0_0_0_1px_color-mix(in_oklch,var(--color-danger)_36%,transparent)] active:scale-[0.97] active:bg-danger/20",
);

export const STOP_SLOT_HOLD_MS = 400;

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
      className={cn(TILE, STOP_TONE)}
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

const MORPH = cn(
  "[background-image:linear-gradient(180deg,var(--button-top),var(--button-bottom))]",
  "transition-[background-color,color,box-shadow,opacity,transform,--button-top,--button-bottom] duration-150 ease-out",
);

const TONE = {
  ready: cn(
    "[--button-shadow:inset_0_0_0_1px_transparent,var(--shadow-primary)]",
    "active:scale-[0.97] data-disabled:opacity-50",
  ),
  empty: cn(GLASS, "text-fg-muted data-disabled:opacity-100"),
  stop: STOP_TONE,
} as const;

const GLYPH_LAYER = "pointer-events-none absolute inset-0 flex items-center justify-center";

const glyphState = (shown: boolean) =>
  shown ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.85 };

function ComposerActionGlyphs({ state }: { readonly state: keyof typeof TONE }) {
  return (
    <>
      <motion.span
        aria-hidden
        className={cn(
          GLYPH_LAYER,
          "transition-colors duration-150 ease-out",
          state === "ready" ? "text-on-primary" : "text-fg-muted",
        )}
        initial={false}
        animate={glyphState(state !== "stop")}
        transition={spring.snappy}
      >
        <SendArrowIcon />
      </motion.span>
      <motion.span
        aria-hidden
        className={cn(GLYPH_LAYER, "text-danger")}
        initial={false}
        animate={glyphState(state === "stop")}
        transition={spring.snappy}
      >
        <StopGlyph />
      </motion.span>
    </>
  );
}

/**
 * While a turn runs with nothing typed, the send slot becomes Stop; a draft turns it back into
 * Send. One button morphs between them so focus, size, and the tooltip anchor never change.
 */
export function ComposerPrimaryAction({
  label,
  stopLabel,
  hint,
  ready,
  disabled,
  onStop,
}: {
  readonly label: string;
  readonly stopLabel: string;
  readonly hint: string | undefined;
  readonly ready: boolean;
  readonly disabled: boolean;
  readonly onStop: (() => void) | undefined;
}) {
  const stop = ready ? undefined : onStop;
  const state = stop !== undefined ? "stop" : ready ? "ready" : "empty";

  return (
    <Button
      type={stop !== undefined ? "button" : "submit"}
      variant={ready ? "primary" : "quiet"}
      size="icon"
      aria-label={stop !== undefined ? stopLabel : label}
      tooltip={hint}
      aria-description={hint}
      disabled={stop === undefined && disabled}
      focusableWhenDisabled
      onClick={stop}
      data-send-state={state}
      className={cn(TILE, MORPH, TONE[state])}
    >
      <ComposerActionGlyphs state={state} />
    </Button>
  );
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
