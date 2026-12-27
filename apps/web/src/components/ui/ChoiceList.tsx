import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { cn } from "@/lib/utils.ts";

interface ChoiceListProps<Value extends string> {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{
    readonly value: Value;
    readonly name: string;
    readonly description: string;
  }>;
  readonly onValueChange: (value: Value) => void;
  /** Wide enough for the longest name, so the descriptions line up. */
  readonly nameClassName: string;
}

/** A short list to pick one from, where each option needs a line of explanation. */
export function ChoiceList<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  nameClassName,
}: ChoiceListProps<Value>) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        const picked = options.find((option) => option.value === next);
        if (picked !== undefined) onValueChange(picked.value);
      }}
      className="flex flex-col gap-px"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Radio.Root
            key={option.value}
            value={option.value}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-control px-3 py-2 text-left outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
              selected ? "bg-fg/8" : "hover:bg-(--wash)",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "grid size-4 shrink-0 place-items-center rounded-full",
                selected ? "bg-primary" : "bg-fg/14",
              )}
            >
              {selected && <span className="size-1.5 rounded-full bg-on-primary" />}
            </span>
            <span className={cn("shrink-0 text-body font-medium text-fg", nameClassName)}>
              {option.name}
            </span>
            <span className="min-w-0 text-label text-pretty text-fg-muted">
              {option.description}
            </span>
          </Radio.Root>
        );
      })}
    </RadioGroup>
  );
}
