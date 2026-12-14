import type { RefObject } from "react";
import { type AutoScroller, distanceFromBottom } from "./autoScroller.ts";
import type { EndRoom } from "./endRoom.ts";
import type { ScrollMark } from "./pinRules.ts";

export const keepNothing = () => {};

export type ReserveRef = (el: HTMLElement | null) => (() => void) | undefined;

/**
 * For a list that mounts content above the reader. WebKit has no CSS scroll anchoring, so the
 * scroll offset has to follow the added height by hand.
 */
export interface ScrollHold {
  /** A resize above the reader is only corrected later while the view follows the bottom. */
  readonly isPinned: () => boolean;
  /**
   * Notes the reader's place before content mounts above them. The returned function, called once
   * that content is in the DOM, keeps the reader on the same content.
   */
  readonly holdPlace: () => () => void;
  /**
   * Content at the end calls this as it starts to leave and the result once it is gone. While a
   * view that follows the end holds, the height that content gives back stays as blank room under
   * the transcript, so the text in view holds still instead of sliding down as the offset clamps.
   */
  readonly holdEnd: () => () => void;
  /** How far a follow that is still easing will still move the content: blank room under it doesn't count. */
  readonly travelLeft: () => number;
  /**
   * A ref for the anchored turn's box, `extraPx` taller than the view's reserve. The view writes
   * its `min-height` straight to the box as it resizes, so a resize never renders.
   */
  readonly anchorReserve: (extraPx: number) => ReserveRef;
  /** The same for a reserve box that reaches past the content's flow instead of sizing a turn. */
  readonly overflowReserve: ReserveRef;
}

export interface ScrollHoldSource {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly pinned: () => boolean;
  readonly mark: ScrollMark;
  readonly room: EndRoom;
  readonly scroller: AutoScroller;
  readonly holdEnd: () => () => void;
  readonly anchorReserve: (extraPx: number) => ReserveRef;
  readonly overflowReserve: ReserveRef;
}

interface PlaceInView {
  readonly height: number;
  readonly top: number;
}

/** The reader's place, written from the offsets already read rather than re-measuring the box. */
const holdPlaceAt = (el: HTMLDivElement, mark: ScrollMark, before: PlaceInView) => () => {
  const viewportPx = el.clientHeight;
  const height = el.scrollHeight;
  const delta = height - before.height;
  const top =
    delta > 0 ? Math.min(before.top + delta, Math.max(0, height - viewportPx)) : el.scrollTop;
  if (delta > 0) el.scrollTop = top;
  // Without this the correction reads as the reader scrolling down, which pins them again.
  mark.set(top, Math.max(0, height - top - viewportPx));
};

export const contentOf = (
  scrollRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null> | undefined,
): HTMLElement | null => {
  const content = contentRef?.current ?? scrollRef.current?.firstElementChild;
  return content instanceof HTMLElement ? content : null;
};

export const landAtBottom = (
  el: HTMLDivElement,
  mark: ScrollMark,
): { readonly clientHeight: number; readonly scrollHeight: number } => {
  const scrollHeight = el.scrollHeight;
  const clientHeight = el.clientHeight;
  if (scrollHeight > clientHeight) {
    el.scrollTop = scrollHeight;
    mark.set(el.scrollTop, 0);
  } else {
    if (el.scrollTop !== 0) el.scrollTop = 0;
    mark.set(0, 0);
  }
  return { clientHeight, scrollHeight };
};

export const makeScrollHold = (source: ScrollHoldSource): ScrollHold => ({
  isPinned: source.pinned,
  holdPlace: () => {
    const el = source.scrollRef.current;
    if (el === null) return keepNothing;
    return holdPlaceAt(el, source.mark, { height: el.scrollHeight, top: el.scrollTop });
  },
  holdEnd: source.holdEnd,
  travelLeft: () => {
    const el = source.scrollRef.current;
    if (el === null || !source.scroller.isActive()) return 0;
    return Math.max(0, distanceFromBottom(el) - source.room.heldPx());
  },
  anchorReserve: source.anchorReserve,
  overflowReserve: source.overflowReserve,
});
