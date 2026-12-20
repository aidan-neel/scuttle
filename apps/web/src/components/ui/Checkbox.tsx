import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Check } from "@mynaui/icons-react";
import { Icon } from "./Icon.tsx";

interface CheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  children: string;
}

export function Checkbox({ checked, onCheckedChange, disabled, children }: CheckboxProps) {
  return (
    <BaseCheckbox.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      className="group/check inline-flex min-h-6 cursor-pointer items-center gap-2 text-label text-fg outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-40"
    >
      <span className="grid size-4 shrink-0 place-items-center rounded-sm border border-edge-strong bg-panel text-on-primary transition-colors group-hover/check:bg-(--wash) group-focus-visible/check:shadow-focus group-data-checked/check:border-primary group-data-checked/check:bg-primary">
        <BaseCheckbox.Indicator>
          <Icon icon={Check} className="size-3.5" strokeWidth={3} />
        </BaseCheckbox.Indicator>
      </span>
      {children}
    </BaseCheckbox.Root>
  );
}
