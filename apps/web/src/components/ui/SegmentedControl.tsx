import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { HorizontalSlidingIndicator } from "./SlidingTabIndicator.tsx";

export interface SegmentOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly hint?: string;
  readonly detail?: string;
}

interface SegmentedControlProps<Value extends string> {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<SegmentOption<Value>>;
  readonly onValueChange: (value: Value) => void;
  readonly disabled?: boolean;
  readonly className?: string;
}

export function SegmentedControl<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  disabled = false,
  className,
}: SegmentedControlProps<Value>) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const picked = options.find((option) => option.value === next);
        if (picked !== undefined) onValueChange(picked.value);
      }}
      className={cn(
        "relative flex h-7 items-center gap-0.5 rounded-(--segment-radius) bg-(--wash) p-0.5 [--segment-radius:var(--radius-control)]",
        className,
      )}
    >
      <HorizontalSlidingIndicator
        activeKey={value}
        className="rounded-[calc(var(--segment-radius)-2px)] bg-menu shadow-[inset_0_0_0_1px_var(--color-edge)]"
      />
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          title={option.hint}
          className="relative z-10 flex h-6 flex-1 cursor-pointer items-center justify-center gap-1 rounded-[calc(var(--segment-radius)-2px)] px-2 text-meta whitespace-nowrap text-fg-muted outline-none transition-colors duration-(--dur-hover) select-none hover:text-fg-secondary focus-visible:shadow-focus data-checked:text-fg data-disabled:cursor-default data-disabled:opacity-40 [&_svg]:size-3 [&_svg]:shrink-0"
        >
          {option.icon}
          <span>{option.label}</span>
          {option.detail !== undefined && (
            <span className="text-fg-faint tabular-nums">{option.detail}</span>
          )}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
