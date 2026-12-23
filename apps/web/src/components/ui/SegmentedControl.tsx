import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SegmentOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly hint?: string;
  readonly detail?: string;
}

type SegmentedControlSize = "md" | "lg";

const SIZE_CLASS: Record<
  SegmentedControlSize,
  { readonly track: string; readonly segment: string }
> = {
  md: { track: "h-7", segment: "h-6 px-2 text-meta" },
  lg: { track: "h-8.5", segment: "h-7.5 min-w-17 px-3.5 text-body" },
};

interface SegmentedControlProps<Value extends string> {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<SegmentOption<Value>>;
  readonly onValueChange: (value: Value) => void;
  readonly size?: SegmentedControlSize;
  readonly disabled?: boolean;
  readonly className?: string;
}

export function SegmentedControl<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  size = "md",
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
        "relative flex items-center gap-0.5 rounded-(--segment-radius) bg-black/25 p-0.5 [--segment-radius:var(--radius-control)] in-data-[appearance=light]:bg-(--wash)",
        SIZE_CLASS[size].track,
        className,
      )}
    >
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          title={option.hint}
          className={cn(
            "relative z-10 flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-[calc(var(--segment-radius)-2px)] whitespace-nowrap text-fg-muted outline-none transition-colors duration-(--dur-hover) select-none hover:text-fg-secondary focus-visible:shadow-focus data-checked:bg-fg/12 data-checked:text-fg data-disabled:cursor-default data-disabled:opacity-40 in-data-[appearance=light]:data-checked:bg-canvas [&_svg]:size-3 [&_svg]:shrink-0",
            SIZE_CLASS[size].segment,
          )}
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
