import { fitBesideRail } from "./railFit.ts";

const RAIL_WIDTH = "--rail-fit";
const RAIL_CLEARANCE = "--rail-clearance";
const COLUMN_WIDTH = "--container-composer";
const RAIL_SLOT = "[data-crew-rail-slot]";

export interface Placement {
  /** Where the conversation rests on x. */
  readonly rest: number;
  /** The reading column's width cap. */
  readonly column: number;
  /** The reading column's width with nothing beside it. */
  readonly full: number;
  /** The open rail floats over the conversation instead of beside it. */
  readonly over: boolean;
  /** The width a docked rail takes from the conversation panel. 0 when it floats or is closed. */
  readonly docked: number;
}

export const placeColumn = (box: HTMLElement, content: HTMLElement, open: boolean): Placement => {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const column = Number.parseFloat(getComputedStyle(box).getPropertyValue(COLUMN_WIDTH)) * rem;
  if (!open) return { rest: 0, column, full: column, over: false, docked: 0 };

  const slot = box.querySelector<HTMLElement>(RAIL_SLOT);
  const floating = slot !== null && getComputedStyle(slot).position === "absolute";
  const docked = slot === null || floating ? 0 : slot.offsetWidth;
  const fit = floating ? fitBesideRail(content.offsetWidth, column, rem) : null;
  const beside = fit?.kind === "beside" ? fit : null;
  const capped = beside !== null && beside.column < column ? beside.column : column;

  if (beside === null) {
    box.style.removeProperty(RAIL_WIDTH);
    box.style.removeProperty(RAIL_CLEARANCE);
    return { rest: 0, column: capped, full: column, over: fit?.kind === "over", docked };
  }
  box.style.setProperty(RAIL_WIDTH, `${beside.rail}px`);
  box.style.setProperty(RAIL_CLEARANCE, "0px");

  return { rest: -beside.shift, column: capped, full: column, over: false, docked };
};
