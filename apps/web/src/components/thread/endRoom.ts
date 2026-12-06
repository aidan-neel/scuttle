import { relaxedRoomPx } from "./pinRules.ts";

const ROUNDING_PX = 0.5;

interface EndHold {
  floorPx: number;
  count: number;
}

/**
 * Blank room under a transcript's content, so a view that follows the end never has its offset
 * clamped when content at the end leaves. While a box leaves, a floor holds the content at the
 * height it had, so no layout pass ever sees it shorter. Once the box is gone, the floor becomes
 * bottom padding, which content that grows afterwards fills before the view has to follow it.
 */
export interface EndRoom {
  /** Content at the end starts to leave. Returns the release, to call once it is gone. */
  readonly hold: (content: HTMLElement, scroller: HTMLElement) => () => void;
  /** Gives back room below the end of the view. True when the room shrank. */
  readonly relax: (content: HTMLElement, viewEndPx: number) => boolean;
  /**
   * The view resized: the room it stood on resizes with it, like an anchored turn's reserve.
   * Returns how far the room grew, which is neither content growth nor a move of the view.
   */
  readonly resize: (content: HTMLElement, viewportShrinkPx: number) => number;
  /**
   * Content in flow grew: it fills the room before the view has to move. An anchored reserve
   * that reaches further is not content, so it never spends the room.
   */
  readonly fill: (content: HTMLElement) => void;
  readonly clear: (content: HTMLElement | null) => void;
}

const setFloor = (content: HTMLElement, px: number | null) => {
  content.style.minHeight = px === null ? "" : `${px}px`;
  // An explicit minimum replaces a flex item's automatic one, which would let it shrink.
  content.style.flexShrink = px === null ? "" : "0";
};

export const makeEndRoom = (
  nextFrame: (callback: () => void) => void = (callback) => requestAnimationFrame(callback),
): EndRoom => {
  let roomPx = 0;
  let held: EndHold | null = null;
  let flowPx: number | null = null;

  const writeRoom = (content: HTMLElement, px: number) => {
    const next = px > ROUNDING_PX ? px : 0;
    if (Math.abs(next - roomPx) < ROUNDING_PX) return false;
    roomPx = next;
    content.style.paddingBottom = next > 0 ? `${next}px` : "";
    return true;
  };

  const flowOf = (content: HTMLElement) => content.getBoundingClientRect().height - roomPx;

  // Measuring without the floor clamps the offset for a moment, so it is put back before paint.
  const settleHold = (content: HTMLElement, scroller: HTMLElement, hold: EndHold) => {
    held = null;
    const topPx = scroller.scrollTop;
    setFloor(content, null);
    const shortPx = hold.floorPx - content.getBoundingClientRect().height;
    if (shortPx > 0) writeRoom(content, roomPx + shortPx);
    flowPx = flowOf(content);
    scroller.scrollTop = topPx;
  };

  return {
    hold: (content, scroller) => {
      const heightPx = content.getBoundingClientRect().height;
      const hold = held ?? { floorPx: heightPx, count: 0 };
      hold.floorPx = Math.max(hold.floorPx, heightPx);
      hold.count += 1;
      held = hold;
      setFloor(content, hold.floorPx);
      let open = true;
      // Lets go a frame after the box is gone, once every layout that saw it leave has run.
      return () => {
        if (!open) return;
        open = false;
        nextFrame(() => {
          hold.count -= 1;
          if (hold.count === 0 && held === hold) settleHold(content, scroller, hold);
        });
      };
    },
    relax: (content, viewEndPx) => {
      if (roomPx === 0) return false;
      const slackPx = content.getBoundingClientRect().bottom - viewEndPx;
      return writeRoom(content, relaxedRoomPx(roomPx, slackPx));
    },
    resize: (content, viewportShrinkPx) => {
      if (held !== null) {
        held.floorPx -= viewportShrinkPx;
        setFloor(content, held.floorPx);
        return -viewportShrinkPx;
      }
      const beforePx = roomPx;
      if (roomPx > 0) writeRoom(content, roomPx - viewportShrinkPx);
      return roomPx - beforePx;
    },
    fill: (content) => {
      if (held !== null) return;
      const nowPx = flowOf(content);
      const growthPx = flowPx === null ? 0 : nowPx - flowPx;
      if (growthPx > 0 && roomPx > 0) writeRoom(content, roomPx - Math.min(growthPx, roomPx));
      flowPx = flowOf(content);
    },
    clear: (content) => {
      if (content !== null) {
        setFloor(content, null);
        content.style.paddingBottom = "";
      }
      roomPx = 0;
      held = null;
      flowPx = null;
    },
  };
};
