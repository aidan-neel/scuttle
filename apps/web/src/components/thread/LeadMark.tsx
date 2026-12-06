import type { ReactNode } from "react";
import { BOT_INLINE_AVATAR } from "./botGutter.ts";

/**
 * Centres the 24px face on the row's one line of text. The line box's middle sits half a pixel
 * above the capitals' midline, and a lowercase line reads lower still, so the face drops 1px to sit
 * between the capitals' and the x-height's midlines.
 */
const ON_ROW_MIDDLE = "top-[calc(50%+1px)] -translate-y-1/2";

/**
 * Marks a live row as the Lead's: a 24px slot hung off the left of the row's centred text, out of
 * flow, so the text stays centred when the face glides away. The gutter face glides into this slot;
 * below the gutter breakpoint, where that face is hidden, the slot shows the face itself. The parent
 * must be `relative` and wrap only the text, one line tall, so its middle is the text's middle.
 */
export function LeadMark({ face }: { readonly face: ReactNode }) {
  return (
    <span
      data-lead-slot="beside"
      className={`pointer-events-none absolute right-full mr-1.5 size-6 ${ON_ROW_MIDDLE}`}
    >
      <span data-lead-inline="" className={BOT_INLINE_AVATAR}>
        {face}
      </span>
    </span>
  );
}
