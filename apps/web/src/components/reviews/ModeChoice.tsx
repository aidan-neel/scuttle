import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReviewMode } from "@scuttle/contracts";
import { cn } from "@/lib/utils.ts";
import { MODE_DESCRIPTION, MODE_LABEL, REVIEW_MODES } from "./reviewModel.ts";

export function ModeChoice({
  value,
  onChange,
}: {
  readonly value: ReviewMode;
  readonly onChange: (mode: ReviewMode) => void;
}) {
  return (
    <RadioGroup
      aria-label="Mode"
      value={value}
      onValueChange={(next) => {
        const picked = REVIEW_MODES.find((mode) => mode === next);
        if (picked !== undefined) onChange(picked);
      }}
      className="flex flex-col gap-px"
    >
      {REVIEW_MODES.map((mode) => (
        <Radio.Root
          key={mode}
          value={mode}
          className={cn(
            "flex cursor-pointer items-center gap-3 rounded-control px-3 py-2 text-left outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
            mode === value ? "bg-fg/8" : "hover:bg-(--wash)",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "grid size-4 shrink-0 place-items-center rounded-full",
              mode === value ? "bg-primary" : "bg-fg/14",
            )}
          >
            {mode === value && <span className="size-1.5 rounded-full bg-on-primary" />}
          </span>
          <span className="w-10 shrink-0 text-body font-medium text-fg">{MODE_LABEL[mode]}</span>
          <span className="min-w-0 text-label text-pretty text-fg-muted">
            {MODE_DESCRIPTION[mode]}
          </span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
