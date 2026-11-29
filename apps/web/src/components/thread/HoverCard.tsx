import { PreviewCard } from "@base-ui/react/preview-card";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

const OPEN_DELAY_MS = 350;
const CLOSE_DELAY_MS = 120;

export const LINK_CLASS =
  "cursor-pointer rounded-[0.1875rem] text-input no-underline decoration-input/50 underline-offset-2 outline-none transition-colors hover:underline focus-visible:shadow-focus";
export const INLINE_ICON_CLASS = "mr-[0.2em] inline-block size-[0.875em] align-[-0.125em]";
export const PILL_CLASS =
  "inline-flex h-[1.125rem] shrink-0 items-center rounded-chip border px-1.5 text-[0.6875rem] leading-none font-medium";
const POPUP_CLASS =
  "origin-(--transform-origin) rounded-card border border-edge bg-menu p-3 text-left text-label font-normal text-fg shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

export function HoverCard({
  trigger,
  onOpen,
  side = "top",
  className,
  children,
}: {
  readonly trigger: ReactElement;
  readonly onOpen?: () => void;
  readonly side?: "top" | "bottom";
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <PreviewCard.Root
      onOpenChange={(open) => {
        if (open) onOpen?.();
      }}
    >
      <PreviewCard.Trigger
        delay={OPEN_DELAY_MS}
        closeDelay={CLOSE_DELAY_MS}
        onMouseEnter={onOpen}
        render={trigger}
      />
      <PreviewCard.Portal>
        <PreviewCard.Positioner side={side} align="start" sideOffset={6} className="z-50">
          <PreviewCard.Popup
            className={cn(POPUP_CLASS, className ?? "w-[min(20rem,calc(100vw-1.5rem))]")}
          >
            {children}
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}
