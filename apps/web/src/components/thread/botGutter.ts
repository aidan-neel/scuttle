import { createContext } from "react";

/**
 * Where the Lead's face sits on its turn's work row: in the gutter left of the reading column, or
 * at the column's left edge below the 54.5rem gutter breakpoint. The row's one line of text is
 * centred in it; the face drops 1px from the row's middle, between the capitals' midline and the
 * x-height's, because the line box's middle sits above both.
 */
export const LEAD_FACE_SPOT =
  "pointer-events-none absolute -left-9 top-[calc(50%+1px)] size-6 -translate-y-1/2 @max-[54.5rem]/transcript:left-0";

/**
 * Called when a turn's Lead face mounts, so the view lets the face on the turn that held it before
 * fade out only then and the Lead's face is lit somewhere on every frame of a hand-over.
 */
export const LeadFaceLandedContext = createContext<(turnId: string) => void>(() => undefined);
