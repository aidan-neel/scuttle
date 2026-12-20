import { Radio } from "@base-ui/react/radio";
import { RadioGroup as BaseRadioGroup } from "@base-ui/react/radio-group";

interface RadioGroupProps<Value extends string> {
  label: string;
  value: Value;
  onValueChange: (value: Value) => void;
  options: readonly { value: Value; label: string; disabled?: boolean }[];
}

export function RadioGroup<Value extends string>({
  label,
  value,
  onValueChange,
  options,
}: RadioGroupProps<Value>) {
  return (
    <BaseRadioGroup
      aria-label={label}
      value={value}
      onValueChange={onValueChange}
      className="flex flex-col gap-1"
    >
      {options.map((option) => (
        <label
          key={option.value}
          className="flex min-h-6 cursor-pointer items-center gap-2 text-label text-fg select-none has-data-disabled:cursor-default has-data-disabled:opacity-40"
        >
          <Radio.Root
            value={option.value}
            disabled={option.disabled}
            className="grid size-4 shrink-0 place-items-center rounded-full border border-edge-strong bg-panel outline-none transition-colors hover:bg-(--wash) focus-visible:shadow-focus data-checked:border-primary data-checked:bg-primary data-disabled:pointer-events-none"
          >
            <Radio.Indicator className="size-2 rounded-full bg-on-primary" />
          </Radio.Root>
          {option.label}
        </label>
      ))}
    </BaseRadioGroup>
  );
}
