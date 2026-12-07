import { Check as CheckIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { SwapText } from "@/components/ui/SwapText.tsx";
import { cn } from "@/lib/utils";
import { AUTH_COPY, AUTH_MODES, type AuthMode } from "./authForm.ts";

export type SubmitPhase = "idle" | "busy" | "done";

export function AuthModeSwitch({
  mode,
  locked,
  onChange,
}: {
  readonly mode: AuthMode;
  readonly locked: boolean;
  readonly onChange: (mode: AuthMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Account"
      className="relative flex h-8 rounded-control bg-fg/[0.05] p-0.5 shadow-[inset_0_0_0_1px_var(--color-edge)]"
    >
      <HorizontalSlidingIndicator
        activeKey={mode}
        className="rounded-[calc(var(--radius-control)-2px)] shadow-raised [background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))]"
      />
      {AUTH_MODES.map((option) => {
        const active = option === mode;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            aria-disabled={locked || undefined}
            onClick={() => {
              if (!locked && !active) onChange(option);
            }}
            className={cn(
              "relative flex-1 cursor-pointer rounded-[calc(var(--radius-control)-2px)] text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              active ? "font-medium text-fg" : "text-fg-muted hover:text-fg-secondary",
            )}
          >
            <span className="relative z-10">{AUTH_COPY[option].tab}</span>
          </button>
        );
      })}
    </div>
  );
}

const SUBMIT_GLYPH = {
  idle: null,
  busy: (
    <span aria-hidden className="grid place-items-center">
      <DotSpinner variant="loading" label="" />
    </span>
  ),
  done: <Icon icon={CheckIcon} strokeWidth={2.2} className="motion-safe:animate-check-pop" />,
} as const;

export function AuthSubmit({
  mode,
  phase,
  quiet,
}: {
  readonly mode: AuthMode;
  readonly phase: SubmitPhase;
  readonly quiet: boolean;
}) {
  const copy = AUTH_COPY[mode];
  const label = phase === "busy" ? copy.busy : phase === "done" ? copy.done : copy.submit;

  return (
    <Button
      type="submit"
      variant={quiet ? "secondary" : "primary"}
      size="lg"
      aria-busy={phase === "busy" || undefined}
      className="h-9 w-full active:scale-[0.99]"
    >
      <SwapText swapKey={`${phase}:${label}`} className="gap-2">
        {SUBMIT_GLYPH[phase]}
        {label}
      </SwapText>
    </Button>
  );
}
