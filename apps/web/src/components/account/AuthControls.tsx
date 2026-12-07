import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Check as CheckIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { SwapText } from "@/components/ui/SwapText.tsx";
import { cn } from "@/lib/utils";
import { AUTH_COPY, AUTH_MODES, type AuthMode } from "./authForm.ts";

export type SubmitPhase = "idle" | "busy" | "done";

const SEGMENT_RADIUS = "rounded-[calc(var(--radius-control)-2px)]";

const isAuthMode = (value: unknown): value is AuthMode => AUTH_MODES.some((mode) => mode === value);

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
    <RadioGroup
      aria-label="Account"
      value={mode}
      disabled={locked}
      onValueChange={(value) => {
        if (isAuthMode(value)) onChange(value);
      }}
      className="relative flex h-8 rounded-control bg-fg/[0.05] p-0.5 in-data-[appearance=light]:[box-shadow:inset_0_0_0_1px_color-mix(in_oklab,var(--color-edge)_60%,transparent)]"
    >
      <HorizontalSlidingIndicator
        activeKey={mode}
        className={`${SEGMENT_RADIUS} shadow-raised [background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))]`}
      />
      {AUTH_MODES.map((option) => (
        <Radio.Root
          key={option}
          value={option}
          className={cn(
            "relative grid flex-1 cursor-pointer place-items-center text-label text-fg-muted outline-none select-none",
            "transition-[color,opacity] duration-(--dur-hover) ease-hover hover:text-fg-secondary focus-visible:shadow-focus",
            "data-checked:font-medium data-checked:text-fg data-disabled:cursor-default data-disabled:opacity-60",
            SEGMENT_RADIUS,
          )}
        >
          <span className="relative z-10">{AUTH_COPY[option].tab}</span>
        </Radio.Root>
      ))}
    </RadioGroup>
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
  waiting,
}: {
  readonly mode: AuthMode;
  readonly phase: SubmitPhase;
  /** GitHub sign-in is underway, so the password path steps back until it finishes or is cancelled. */
  readonly waiting: boolean;
}) {
  const copy = AUTH_COPY[mode];
  const label = phase === "busy" ? copy.busy : phase === "done" ? copy.done : copy.submit;

  return (
    <Button
      type="submit"
      variant={waiting ? "secondary" : "primary"}
      size="lg"
      disabled={waiting}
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
