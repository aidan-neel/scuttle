import { MAX_FOLLOW_STEP_PX, stepSpring } from "./autoScroller.ts";
import { relaxedRoomPx } from "./pinRules.ts";

const ROUNDING_PX = 0.5;
const FRAME_MS = 1000 / 60;
const MAX_FRAME_MS = 64;
const MIN_DRAIN_STEP_PX = 1;

/** Set on the live end of a transcript while nothing there is live: no activity, ask or worker. */
export const QUIET_END = "data-end-quiet";

/** An anchored turn's reserve, which reaches past the content's flow without being part of it. */
const RESERVE = "[data-anchor-reserve]";

interface EndHold {
  floorPx: number;
  count: number;
}

/**
 * Blank room under a transcript's content, so a view that follows the end never has its offset
 * clamped when content at the end leaves while the end is still live. While a box leaves, a floor
 * holds the content at the height it had, so no layout pass ever sees it shorter. Once the box is
 * gone, the floor becomes bottom padding, only as much as the view still stands on: a reserve or
 * content that reaches its end already spends it. Content that grows afterwards fills the room
 * before the view has to follow it. Once the end is quiet, the room drains, and a box that leaves
 * a quiet end keeps no room at all: the view's end follows its exit down.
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
  /** Layout changed: content or a reserve that reaches the view's end spends the room. */
  readonly fill: (content: HTMLElement) => void;
  readonly clear: (content: HTMLElement | null) => void;
}

// A write that changes nothing would still wake the observers that settle each layout change.
const setFloor = (content: HTMLElement, px: number | null) => {
  const floor = px === null ? "" : `${px}px`;
  if (content.style.minHeight === floor) return;
  content.style.minHeight = floor;
  // An explicit minimum replaces a flex item's automatic one, which would let it shrink.
  content.style.flexShrink = px === null ? "" : "0";
};

const paddingBottomOf = (el: Element) => Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;

/** How far below the content's top an anchored reserve reaches, as content would. */
const reserveReachPx = (content: HTMLElement) => {
  const topPx = content.getBoundingClientRect().top;
  const reaches = [...content.querySelectorAll(RESERVE)].map(
    (el) => el.getBoundingClientRect().bottom - paddingBottomOf(el) - topPx,
  );

  return Math.max(0, ...reaches);
};

const isQuiet = (content: HTMLElement) => content.querySelector(`[${QUIET_END}]`) !== null;

const prefersSmooth = () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const makeEndRoom = (
  nextFrame: (callback: () => void) => void = (callback) => requestAnimationFrame(callback),
): EndRoom => {
  let roomPx = 0;
  let held: EndHold | null = null;
  let leavingQuietly = 0;
  let flowPx: number | null = null;
  let drainRun = 0;
  let draining = false;

  const writeRoom = (content: HTMLElement, px: number) => {
    const next = px > ROUNDING_PX ? px : 0;
    if (Math.abs(next - roomPx) < ROUNDING_PX) return false;
    roomPx = next;
    content.style.paddingBottom = next > 0 ? `${next}px` : "";
    return true;
  };

  const flowOf = (content: HTMLElement) => content.getBoundingClientRect().height - roomPx;

  /** Room that keeps the content reaching `endPx`: none once a reserve reaches it instead. */
  const roomTo = (content: HTMLElement, endPx: number) =>
    reserveReachPx(content) >= endPx - ROUNDING_PX ? 0 : endPx - flowOf(content);

  const stopDrain = () => {
    drainRun += 1;
    draining = false;
  };

  // Eases the room out the way a pinned follow moves, a bounded step per frame.
  const easeOut = (content: HTMLElement) => {
    const run = drainRun;
    let velocity = 0;
    let lastMs: number | null = null;
    const step = () => {
      if (run !== drainRun) return;
      if (!isQuiet(content)) {
        draining = false;
        return;
      }
      const nowMs = performance.now();
      const dtMs = lastMs === null ? FRAME_MS : Math.min(MAX_FRAME_MS, nowMs - lastMs);
      lastMs = nowMs;
      const sprung = stepSpring({ offset: roomPx, velocity }, dtMs);
      const capPx = (MAX_FOLLOW_STEP_PX * Math.min(dtMs, FRAME_MS)) / FRAME_MS;
      velocity = sprung.velocity;
      const nextPx = Math.max(sprung.offset, roomPx - capPx);
      writeRoom(content, Math.max(0, Math.min(roomPx - MIN_DRAIN_STEP_PX, nextPx)));
      if (roomPx > 0) nextFrame(step);
      else draining = false;
    };
    nextFrame(step);
  };

  const drain = (content: HTMLElement) => {
    if (held !== null || leavingQuietly > 0 || roomPx === 0 || draining) return;
    if (!prefersSmooth()) {
      writeRoom(content, 0);
      return;
    }
    stopDrain();
    draining = true;
    easeOut(content);
  };

  // Measuring without the floor clamps the offset for a moment, so it is put back before paint.
  const settleHold = (content: HTMLElement, scroller: HTMLElement, hold: EndHold) => {
    held = null;
    const topPx = scroller.scrollTop;
    setFloor(content, null);
    writeRoom(content, roomTo(content, hold.floorPx));
    flowPx = flowOf(content);
    scroller.scrollTop = topPx;
    if (isQuiet(content)) drain(content);
  };

  return {
    hold: (content, scroller) => {
      stopDrain();
      if (isQuiet(content)) {
        leavingQuietly += 1;
        let open = true;
        // Lands with the removal, so a view that moves at once moves in that one commit.
        return () => {
          if (!open) return;
          open = false;
          leavingQuietly -= 1;
          if (isQuiet(content)) drain(content);
        };
      }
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
      stopDrain();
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
      if (roomPx > 0 && flowPx !== null) {
        writeRoom(content, Math.min(roomPx, roomTo(content, flowPx + roomPx)));
      }
      flowPx = flowOf(content);
      if (isQuiet(content)) drain(content);
    },
    clear: (content) => {
      stopDrain();
      if (content !== null) {
        setFloor(content, null);
        content.style.paddingBottom = "";
      }
      roomPx = 0;
      held = null;
      flowPx = null;
      leavingQuietly = 0;
    },
  };
};
