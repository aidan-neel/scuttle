import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const TOOLTIP_DELAY_MS = 450;
export const TOOLTIP_GROUP_TIMEOUT_MS = 300;

export type TooltipSide = "top" | "bottom" | "left" | "right";
export type TooltipAlign = "start" | "center" | "end";

const POPUP_CLASS = [
  "max-w-64 origin-(--transform-origin) rounded-chip bg-menu px-2 py-1 text-meta leading-4 font-normal text-fg shadow-menu select-none",
  "transition-[opacity,scale,translate] duration-100 ease-out-quint",
  "data-instant:transition-none",
  "data-starting-style:scale-96 data-starting-style:opacity-0",
  "data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-70",
].join(" ");

export function TooltipProvider({
  delay = TOOLTIP_DELAY_MS,
  timeout = TOOLTIP_GROUP_TIMEOUT_MS,
  children,
}: {
  readonly delay?: number;
  readonly timeout?: number;
  readonly children: ReactNode;
}) {
  return (
    <BaseTooltip.Provider delay={delay} timeout={timeout}>
      {children}
    </BaseTooltip.Provider>
  );
}

interface TooltipProps {
  readonly content: ReactNode;
  readonly side?: TooltipSide | undefined;
  readonly align?: TooltipAlign | undefined;
  readonly sideOffset?: number;
  readonly delay?: number | undefined;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly children: ReactElement;
}

export function Tooltip({
  content,
  side = "top",
  align = "center",
  sideOffset = 6,
  delay,
  disabled = false,
  className,
  children,
}: TooltipProps) {
  if (
    disabled ||
    content === null ||
    content === undefined ||
    content === false ||
    content === ""
  ) {
    return children;
  }

  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger {...(delay !== undefined ? { delay } : {})} render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          className="pointer-events-none z-60 outline-none"
        >
          <BaseTooltip.Popup data-tooltip-popup="" className={cn(POPUP_CLASS, className)}>
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
