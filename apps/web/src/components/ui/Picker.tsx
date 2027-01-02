import { Menu } from "@base-ui/react/menu";
import { ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import { type ReactNode, useRef } from "react";
import { COMPOSER_CONTROL } from "./composerControl.ts";
import { useComposerReturnFocus } from "@/lib/composerFocus.ts";
import { cn } from "@/lib/utils";
import { Icon } from "./Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup, MenuRadioItem, MenuSeparator } from "./Menu.tsx";

export interface PickerOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly fontFamily?: string | undefined;
}

interface PickerAction {
  readonly label: string;
  readonly icon: UiIcon;
  readonly onSelect: () => void;
}

export type PickerVariant = "ghost" | "bare" | "tray" | "pill" | "field";

export const pillTriggerClass = (className?: string, variant: PickerVariant = "pill") =>
  cn(
    "group/pill inline-flex min-w-0 shrink-0 cursor-pointer items-center whitespace-nowrap select-none outline-none",
    "transition-[background-color,color,box-shadow] duration-(--dur-hover) ease-hover",
    "disabled:pointer-events-none disabled:opacity-40",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
    variant === "field"
      ? [
          "h-8 gap-1.5 rounded-control bg-fg/7 shadow-raised pr-2.5 pl-3 text-body text-fg",
          "hover:bg-fg/10 active:bg-fg/12 active:duration-(--dur-tap)",
          "data-popup-open:bg-fg/10",
          "focus-visible:shadow-focus",
          "[&_svg:not([class*=size-])]:size-[0.9375rem]",
        ]
      : variant === "bare"
        ? [
            "h-6 gap-1 rounded-chip px-1.5 text-label text-fg-muted",
            "hover:bg-(--wash) hover:text-fg data-popup-open:text-fg",
            "focus-visible:shadow-focus",
            "[&_svg:not([class*=size-])]:size-[0.8125rem]",
          ]
        : variant === "tray"
          ? [
              COMPOSER_CONTROL,
              "gap-1.5 text-label text-fg-muted",
              "hover:bg-(--wash) hover:text-fg data-popup-open:text-fg",
              "focus-visible:shadow-focus",
              "[&_svg:not([class*=size-])]:size-4",
            ]
          : variant === "ghost"
            ? [
                "h-6 gap-1 rounded-chip px-1.5 text-label text-fg-muted",
                "hover:bg-(--wash) hover:text-fg active:bg-hover active:duration-(--dur-tap)",
                "data-popup-open:bg-(--wash) data-popup-open:text-fg",
                "focus-visible:shadow-focus",
                "[&_svg:not([class*=size-])]:size-[0.8125rem]",
              ]
            : [
                "h-6.5 gap-1.5 rounded-control pr-1.5 pl-2 text-label text-fg-secondary",
                "bg-panel/70 shadow-[inset_0_0_0_1px_var(--color-edge)] backdrop-blur-xs",
                "hover:bg-raised hover:text-fg active:bg-hover active:duration-(--dur-tap)",
                "data-popup-open:bg-raised data-popup-open:text-fg data-popup-open:shadow-[inset_0_0_0_1px_var(--color-edge-strong)]",
                "focus-visible:shadow-[var(--shadow-focus),inset_0_0_0_1px_var(--color-edge-strong)]",
                "[&_svg:not([class*=size-])]:size-[0.9375rem]",
              ],
    className,
  );

export function PillLabel({
  children,
  mono,
  className,
}: {
  children: string;
  mono?: boolean;
  className?: string | undefined;
}) {
  return (
    <span
      title={children}
      className={cn("min-w-0 truncate leading-[1.125rem]", mono && "font-mono", className)}
    >
      {children}
    </span>
  );
}

export function PillChevron() {
  return (
    <Icon
      icon={ChevronDownIcon}
      className="size-[0.8125rem] text-fg-faint transition-[rotate,color] duration-150 ease-out group-hover/pill:text-fg-muted group-data-popup-open/pill:rotate-180 group-data-popup-open/pill:text-fg-muted"
    />
  );
}

export interface PickerProps<Value extends string> {
  label: string;
  value: Value;
  options: ReadonlyArray<PickerOption<Value>>;
  /** The trigger's text while `value` matches no option. */
  placeholder?: string;
  onValueChange: (value: Value) => void;
  /** Called when a menu option gains pointer hover or keyboard focus, for lazy option work. */
  onOptionIntent?: (value: Value) => void;
  icon?: ReactNode;
  action?: PickerAction;
  variant?: PickerVariant;
  side?: "top" | "bottom";
  disabled?: boolean;
  className?: string;
  labelClassName?: string;
  popupClassName?: string;
}

export function Picker<Value extends string>({
  label,
  value,
  options,
  placeholder,
  onValueChange,
  onOptionIntent,
  icon,
  action,
  variant = "pill",
  side = "bottom",
  disabled = false,
  className,
  labelClassName,
  popupClassName,
}: PickerProps<Value>) {
  const current = options.find((option) => option.value === value);
  const labelMayHide = labelClassName !== undefined;
  const popupRef = useRef<HTMLDivElement | null>(null);
  const finalFocus = useComposerReturnFocus(popupRef);

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        disabled={disabled}
        aria-label={`${label}: ${current?.label ?? placeholder ?? ""}`}
        title={labelMayHide ? current?.label : undefined}
        className={pillTriggerClass(className, variant)}
      >
        {icon ?? current?.icon}
        {current && (
          <span
            title={labelMayHide ? undefined : current.label}
            style={current.fontFamily ? { fontFamily: current.fontFamily } : undefined}
            className={cn("min-w-0 truncate leading-[1.125rem]", labelClassName)}
          >
            {current.label}
          </span>
        )}
        {!current && placeholder !== undefined && (
          <span className="min-w-0 truncate leading-[1.125rem] text-fg-muted">{placeholder}</span>
        )}
        <PillChevron />
      </Menu.Trigger>
      <MenuPopup
        label={label}
        side={side}
        popupRef={popupRef}
        finalFocus={finalFocus}
        className={cn(
          "max-h-[min(18rem,var(--available-height,calc(100dvh-4rem)))] max-w-72",
          popupClassName,
        )}
      >
        <Menu.RadioGroup
          value={value}
          onValueChange={(next: unknown) => {
            const picked = options.find((option) => option.value === next);
            if (picked !== undefined) onValueChange(picked.value);
          }}
        >
          {options.map((option) => (
            <MenuRadioItem
              key={option.value}
              value={option.value}
              onIntent={
                onOptionIntent === undefined ? undefined : () => onOptionIntent(option.value)
              }
            >
              {option.icon}
              <span
                style={option.fontFamily ? { fontFamily: option.fontFamily } : undefined}
                className="min-w-0 truncate leading-[1.125rem]"
              >
                {option.label}
              </span>
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
        {action && (
          <>
            <MenuSeparator />
            <Menu.Item className={MENU_ITEM_CLASS} onClick={action.onSelect}>
              <Icon icon={action.icon} className="size-[0.9375rem] text-fg-muted" />
              {action.label}
            </Menu.Item>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
