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

export function ComposerSendButton({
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

export function ComposerStopButton({ onStop }: { readonly onStop: () => void }) {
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
      <span aria-hidden data-stop-glyph="" className="size-2.5 rounded-[0.1875rem] bg-current" />
    </Button>
  );
}
