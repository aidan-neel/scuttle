import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { cn } from "@/lib/utils.ts";

export const PROPERTY_PILL_CLASS =
  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-control bg-fg/6 shadow-raised px-2.5 text-label font-medium text-fg-secondary outline-none transition-[background-color,color,scale] duration-(--dur-hover) ease-hover hover:bg-fg/9 hover:text-fg active:scale-[0.98] focus-visible:shadow-focus data-popup-open:bg-fg/9";

export const POPOVER_CLASS = cn(POPUP_SURFACE_CLASS, "p-2");
