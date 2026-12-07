import type { BotIdenticonSize } from "@/components/ui/BotIdenticon.tsx";
import type { BotCue } from "@/lib/botMood.ts";
import { cn } from "@/lib/utils.ts";

const DOT_SIZE: Readonly<Record<BotIdenticonSize, string>> = {
  sm: "size-1.5 ring-1",
  row: "size-2 ring-[1.5px]",
  rail: "size-2 ring-[1.5px]",
  md: "size-2 ring-[1.5px]",
  lg: "size-2.5 ring-2",
  xl: "size-3.5 ring-[2.5px]",
  hero: "size-4 ring-[3px]",
};

const CUE_FILL: Readonly<Record<BotCue, string>> = {
  attention: "bg-attention",
  danger: "bg-danger",
  done: "bg-success animate-check-pop motion-reduce:animate-none",
  offline: "bg-chrome shadow-[inset_0_0_0_1.5px_var(--color-fg-faint)]",
};

/** The face's corner badge. Decorative: the row's label always says the same thing in words. */
export function BotCueDot({
  cue,
  size,
  className,
}: {
  readonly cue: BotCue;
  readonly size: BotIdenticonSize;
  readonly className?: string | undefined;
}) {
  return (
    <span
      aria-hidden
      data-bot-cue={cue}
      className={cn(
        "pointer-events-none absolute -right-0.5 -bottom-0.5 rounded-full ring-chrome",
        DOT_SIZE[size],
        CUE_FILL[cue],
        className,
      )}
    />
  );
}
