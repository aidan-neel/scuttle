import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useId } from "react";
import { spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";

export interface SegmentOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly hint?: string;
  readonly detail?: string;
}

type SegmentedControlSize = "md" | "lg" | "grid";

const SIZE_CLASS: Record<
  SegmentedControlSize,
  { readonly track: string; readonly segment: string }
> = {
  md: { track: "h-7", segment: "px-2.5" },
  lg: { track: "h-8", segment: "min-w-18 px-3.5" },
  grid: { track: "grid grid-cols-2 sm:grid-cols-3", segment: "h-7 px-2" },
};

/** Set inline, where Motion can counter-scale it while the thumb changes width. */
const THUMB_RADIUS_PX = 7;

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
  const thumbId = useId();
  const still = useReducedMotion() === true || isSoftwareRenderer();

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
        "relative isolate flex items-stretch gap-0.5 rounded-[0.625rem] bg-fg/[0.045] p-[3px] shadow-raised in-data-[appearance=light]:bg-(--wash)",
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
            "relative flex flex-1 cursor-pointer items-center justify-center rounded-[calc(0.625rem-3px)] text-label font-medium whitespace-nowrap text-fg-muted outline-none transition-colors duration-(--dur-hover) select-none hover:text-fg-secondary focus-visible:shadow-focus data-checked:text-fg data-disabled:cursor-default data-disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0",
            SIZE_CLASS[size].segment,
          )}
        >
          {option.value === value && (
            <motion.span
              aria-hidden
              {...(still ? {} : { layoutId: thumbId, layoutDependency: value })}
              transition={spring.snappy}
              style={{ borderRadius: THUMB_RADIUS_PX }}
              className="absolute inset-0 bg-fg/[0.11] in-data-[appearance=light]:bg-canvas in-data-[appearance=light]:shadow-[0_1px_2px_rgb(0_0_0/10%)]"
            />
          )}
          <span className="relative z-10 flex items-center gap-1.5">
            {option.icon}
            {option.label}
            {option.detail !== undefined && (
              <span className="text-fg-faint tabular-nums">{option.detail}</span>
            )}
          </span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
