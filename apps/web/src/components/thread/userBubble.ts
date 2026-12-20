import { cn } from "@/lib/utils";

export const userBubbleClass = (lead: boolean, queued = false) =>
  cn(
    "min-w-0 break-words whitespace-pre-wrap",
    lead
      ? "rounded-[9px] bg-primary px-3 py-1.5 text-sm leading-5 text-on-primary"
      : "rounded-canvas bg-bubble px-3.5 py-2 text-[0.90625rem] leading-[1.5] text-fg",
    queued && "bg-fg/5 text-fg-muted",
  );
