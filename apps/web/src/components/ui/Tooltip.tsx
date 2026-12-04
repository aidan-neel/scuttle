import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { type ReactElement, type ReactNode, useEffect } from "react";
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

const NAVIGATION_KEYS = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
]);
const MODAL_LAYER = '[role="dialog"], [role="alertdialog"]';
const lastInputNavigated = new WeakMap<Document, boolean>();

// Browsers match :focus-visible on focus moved by code after any key press, so a dialog's
// initial or returned focus would pop a tooltip. Only Tab and arrow navigation should.
const watchInputModality = (doc: Document) => {
  if (lastInputNavigated.has(doc)) return;
  lastInputNavigated.set(doc, false);
  doc.addEventListener(
    "keydown",
    (event) => lastInputNavigated.set(doc, NAVIGATION_KEYS.has(event.key)),
    true,
  );
  doc.addEventListener("pointerdown", () => lastInputNavigated.set(doc, false), true);
};

const onTooltipOpenChange = (open: boolean, details: BaseTooltip.Root.ChangeEventDetails) => {
  if (open && details.reason === "trigger-focus" && !lastInputNavigated.get(document)) {
    details.cancel();
    return;
  }

  // Base UI stops Escape at an open tooltip, which would leave the dialog around it open.
  const target = details.event.target;
  if (
    !open &&
    details.reason === "escape-key" &&
    target instanceof Element &&
    target.closest(MODAL_LAYER) !== null
  ) {
    details.allowPropagation();
  }
};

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
  useEffect(() => watchInputModality(document), []);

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
    <BaseTooltip.Root onOpenChange={onTooltipOpenChange}>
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
