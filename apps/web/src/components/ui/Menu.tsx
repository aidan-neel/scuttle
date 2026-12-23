import { ContextMenu } from "@base-ui/react/context-menu";
import { Menu } from "@base-ui/react/menu";
import { Check as CheckIcon, ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "./Icon.tsx";
import { POPUP_SURFACE_CLASS } from "./popupSurface.ts";

const POPUP_CLASS = cn(
  POPUP_SURFACE_CLASS,
  "max-h-[min(26rem,var(--available-height,calc(100dvh-2rem)))] min-w-44 overflow-y-auto overscroll-contain p-1",
);

const SEPARATOR_CLASS = "mx-2 my-1 h-px shrink-0 bg-line";

export const MENU_ITEM_CLASS =
  "flex h-8 cursor-pointer items-center gap-2.5 rounded-control px-2 text-label text-fg outline-none select-none data-disabled:pointer-events-none data-disabled:cursor-default data-disabled:opacity-40 data-highlighted:bg-(--wash) data-checked:bg-(--wash) data-checked:data-highlighted:bg-(--wash-strong) [&_svg:not([class*=size-])]:size-[0.9375rem]";

export const MENU_ITEM_DANGER_CLASS =
  "flex h-8 cursor-pointer items-center gap-2.5 rounded-control px-2 text-label text-danger outline-none select-none data-disabled:pointer-events-none data-disabled:cursor-default data-disabled:opacity-40 data-highlighted:bg-danger/12 data-highlighted:text-danger [&_svg:not([class*=size-])]:size-[0.9375rem]";

export function MenuPopup({
  children,
  label,
  side = "bottom",
  align = "start",
  sideOffset = 6,
  className,
  popupRef,
  finalFocus,
  disableAnchorTracking = false,
}: {
  children: ReactNode;
  label: string;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  className?: string;
  popupRef?: RefObject<HTMLDivElement | null>;
  finalFocus?: Menu.Popup.Props["finalFocus"];
  /** For a trigger that cannot scroll while the menu is open: skips observing its ancestors. */
  disableAnchorTracking?: boolean;
}) {
  // The viewport as an explicit boundary keeps `getClippingRect` from walking every
  // overflow ancestor of the trigger on each position update.
  const viewport = typeof document === "undefined" ? undefined : document.documentElement;

  return (
    <Menu.Portal>
      <Menu.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        positionMethod="fixed"
        collisionBoundary={viewport}
        disableAnchorTracking={disableAnchorTracking}
        className="z-50 outline-none"
      >
        <Menu.Popup
          ref={popupRef}
          aria-label={label}
          finalFocus={finalFocus}
          className={cn(POPUP_CLASS, className)}
        >
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

export function MenuGroup({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Menu.Group className="[&:not(:first-child)]:pt-1">
      <Menu.GroupLabel className="px-2 pt-1.5 pb-1 text-meta font-medium text-fg-faint">
        {label}
      </Menu.GroupLabel>
      {children}
    </Menu.Group>
  );
}

export function MenuSeparator() {
  return <Menu.Separator className={SEPARATOR_CLASS} />;
}

interface MenuRadioItemProps {
  value: string;
  children: ReactNode;
  onIntent?: (() => void) | undefined;
}

export function MenuRadioItem({ value, children, onIntent }: MenuRadioItemProps) {
  return (
    <Menu.RadioItem
      value={value}
      closeOnClick
      onMouseEnter={onIntent}
      onFocus={onIntent}
      className={MENU_ITEM_CLASS}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2.5">{children}</span>
      <Menu.RadioItemIndicator
        keepMounted
        className="text-fg transition-[opacity,scale] duration-150 ease-out-quint data-unchecked:scale-75 data-unchecked:opacity-0"
      >
        <Icon icon={CheckIcon} className="size-[0.9375rem]" />
      </Menu.RadioItemIndicator>
    </Menu.RadioItem>
  );
}

export function ContextMenuPopup({
  children,
  label,
  alignOffset,
  className,
}: {
  readonly children: ReactNode;
  readonly label: string;
  readonly alignOffset?: number;
  readonly className?: string | undefined;
}) {
  return (
    <ContextMenu.Portal>
      <ContextMenu.Positioner
        sideOffset={2}
        alignOffset={alignOffset}
        className="z-50 outline-none"
      >
        <ContextMenu.Popup aria-label={label} className={cn(POPUP_CLASS, className)}>
          {children}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  );
}

export function ContextMenuItem({
  children,
  danger = false,
  disabled,
  onClick,
}: {
  readonly children: ReactNode;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <ContextMenu.Item
      disabled={disabled}
      onClick={onClick}
      className={danger ? MENU_ITEM_DANGER_CLASS : MENU_ITEM_CLASS}
    >
      {children}
    </ContextMenu.Item>
  );
}

export function ContextMenuSubmenu({
  trigger,
  label,
  className,
  children,
}: {
  readonly trigger: ReactNode;
  readonly label: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <ContextMenu.SubmenuRoot>
      <ContextMenu.SubmenuTrigger
        className={cn(MENU_ITEM_CLASS, "data-popup-open:bg-(--wash) data-popup-open:text-fg")}
      >
        {trigger}
        <Icon icon={ChevronRightIcon} className="ml-auto size-[0.8125rem] text-fg-faint" />
      </ContextMenu.SubmenuTrigger>
      <ContextMenuPopup label={label} alignOffset={-4} className={className}>
        {children}
      </ContextMenuPopup>
    </ContextMenu.SubmenuRoot>
  );
}

export function ContextMenuSeparator() {
  return <ContextMenu.Separator className={SEPARATOR_CLASS} />;
}
