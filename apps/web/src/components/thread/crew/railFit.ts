const AVATAR_ROOM_REM = 3.25;
const GAP_REM = 1;
const INSET_REM = 0.5;
const RAIL_MIN_REM = 17;
const RAIL_MAX_REM = 22;
const COLUMN_MIN_REM = 36;

export type RailFit =
  | { readonly kind: "over" }
  | {
      readonly kind: "beside";
      readonly rail: number;
      readonly column: number;
      readonly shift: number;
    };

/**
 * Where a floating rail and the reading column go so the rail hides none of the conversation.
 * The rail takes what the full column leaves (17rem to 22rem), the column narrows only when
 * even a 17rem rail cannot fit beside it, and the column slides left just far enough to clear
 * the rail while its gutter avatar stays on screen. Too narrow for a readable column beside
 * the rail, the rail floats over the conversation instead.
 */
export function fitBesideRail(panels: number, column: number, rem: number): RailFit {
  const reserve = (AVATAR_ROOM_REM + GAP_REM + INSET_REM) * rem;
  const rail = Math.min(
    RAIL_MAX_REM * rem,
    Math.max(RAIL_MIN_REM * rem, panels - reserve - column),
  );
  const width = Math.min(column, panels - reserve - rail);
  if (width < COLUMN_MIN_REM * rem) return { kind: "over" };

  const railLeft = panels - INSET_REM * rem - rail;
  const shift = Math.max(0, (panels + width) / 2 - (railLeft - GAP_REM * rem));

  return {
    kind: "beside",
    rail: Math.floor(rail),
    column: Math.floor(width),
    shift: Math.ceil(shift),
  };
}
