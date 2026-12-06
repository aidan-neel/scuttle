import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";
import { BOT_GUTTER_AVATAR, BOT_INLINE_AVATAR } from "./botGutter.ts";

/**
 * Centres the 24px face on the row's one line of text. The line box's middle sits half a pixel
 * above the capitals' midline, and a lowercase line reads lower still, so the face drops 1px to sit
 * between the capitals' and the x-height's midlines.
 */
const ON_ROW_MIDDLE = "top-[calc(50%+1px)] -translate-y-1/2";

/**
 * Marks a live row as the Lead's: the slot the gutter face glides to, and below the gutter
 * breakpoint the face itself at the row's start. The row must be `relative` and keep its text one
 * line tall, so its middle is the text's middle.
 */
export function LeadMark({ face }: { readonly face: ReactNode }) {
  return (
    <>
      <span data-lead-slot="" className={cn(BOT_GUTTER_AVATAR, ON_ROW_MIDDLE, "h-6 w-0")} />
      <span data-lead-inline="" className={cn(BOT_INLINE_AVATAR, "absolute left-0", ON_ROW_MIDDLE)}>
        {face}
      </span>
    </>
  );
}
