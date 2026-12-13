import { ContextMenu } from "@base-ui/react/context-menu";
import { Menu } from "@base-ui/react/menu";
import { Check as CheckIcon, ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "./Icon.tsx";

const POPUP_CLASS =
  "max-h-[min(24rem,var(--available-height,calc(100dvh-2rem)))] min-w-42 origin-(--transform-origin) overflow-y-auto overscroll-contain rounded-card bg-menu p-1 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:translate-y-0 data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:-translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

export const MENU_ITEM_CLASS =
  "flex h-7 cursor-pointer items-center gap-2 rounded-chip px-2 text-label text-fg-secondary outline-none select-none data-disabled:pointer-events-none data-disabled:cursor-default data-disabled:opacity-40 data-highlighted:bg-(--wash) data-highlighted:text-fg [&_svg:not([class*=size-])]:size-[0.9375rem]";

export const MENU_ITEM_DANGER_CLASS =
  "flex h-7 cursor-pointer items-center gap-2 rounded-chip px-2 text-label text-danger/90 outline-none select-none data-disabled:pointer-events-none data-disabled:cursor-default data-disabled:opacity-40 data-highlighted:bg-danger/12 data-highlighted:text-danger [&_svg:not([class*=size-])]:size-[0.9375rem]";

export function MenuPopup({
  children,
  label,
  side = "bottom",
  align = "start",
  className,
  popupRef,
  finalFocus,
  disableAnchorTracking = false,
}: {
  children: ReactNode;
  label: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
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
        sideOffset={4}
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
    <Menu.Group>
      <Menu.GroupLabel className="px-2 pt-1 pb-0.5 text-meta font-medium text-fg-muted">
        {label}
      </Menu.GroupLabel>
      {children}
    </Menu.Group>
  );
}

export function MenuSeparator() {
  return <Menu.Separator className="mx-1 my-1 h-px bg-edge" />;
}

interface MenuRadioItemProps {
  value: string;
  children: ReactNode;
}

export function MenuRadioItem({ value, children }: MenuRadioItemProps) {
  return (
    <Menu.RadioItem
      value={value}
      closeOnClick
      className={cn(MENU_ITEM_CLASS, "data-checked:text-fg")}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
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
  return <ContextMenu.Separator className="mx-1 my-1 h-px bg-edge" />;
}
