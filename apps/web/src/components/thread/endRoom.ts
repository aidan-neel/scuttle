import { prefersSmooth } from "@/lib/motion.ts";
import { stepSpring } from "./autoScroller.ts";
import { relaxedRoomPx } from "./pinRules.ts";

const ROUNDING_PX = 0.5;
const FRAME_MS = 1000 / 60;
const MAX_FRAME_MS = 64;
const MIN_DRAIN_STEP_PX = 1;
const MAX_DRAIN_STEP_PX = 32;

/** Set on the live end of a transcript while nothing there is live: no activity, ask or worker. */
export const QUIET_END = "data-end-quiet";

/**
 * Set on a live row at the end that grows in place, such as a crew row whose roster gains a
 * worker. The view follows that growth instead of spending end room on it, so a box that arrives
 * below the row a moment later spends the room and the view only ever moves one way. Room the row
 * left by shrinking is spent first, so opening and closing it never piles room up.
 */
export const FOLLOWED_ROW = "data-end-followed";

type EndMark = "quiet" | "followed" | "reserve";

const marked: Record<EndMark, Set<HTMLElement>> = {
  quiet: new Set(),
  followed: new Set(),
  reserve: new Set(),
};

const markRef = (kind: EndMark) => (el: HTMLElement | null) => {
  if (el === null) return undefined;
  marked[kind].add(el);
  return () => {
    marked[kind].delete(el);
  };
};

/**
 * Refs for the boxes the room reads every layout change. Each registers its box, so a settle
 * checks the few boxes there are instead of searching the whole transcript.
 */
export const markQuietEnd = markRef("quiet");
export const markFollowedRow = markRef("followed");
export const markAnchorReserve = markRef("reserve");

const markedIn = (kind: EndMark, content: HTMLElement) => {
  const found: HTMLElement[] = [];
  for (const el of marked[kind]) {
    if (content.contains(el)) found.push(el);
  }

  return found;
};

const followedHeightPx = (content: HTMLElement) =>
  markedIn("followed", content).reduce((sum, row) => sum + row.getBoundingClientRect().height, 0);

/** How long the end stays quiet before it counts as settled: a Lead that wakes sooner finds its room. */
export const QUIET_SETTLE_MS = 600;

// Reduced motion lands a quiet end in the commit that quiets it; a later one would be a second jump.
const quietSettleMs = () => (prefersSmooth() ? QUIET_SETTLE_MS : 0);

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
 * before the view has to follow it. Once the end has stayed quiet for `QUIET_SETTLE_MS` (at once
 * under reduced motion), the room drains, and a box that leaves a settled end keeps no room at all:
 * the view's end follows its exit down. A shorter quiet is a pause between two live moments, so it
 * keeps the room.
 */
export interface EndRoom {
  /** Content at the end starts to leave. Returns the release, to call once it is gone. */
  readonly hold: (content: HTMLElement, scroller: HTMLElement) => () => void;
  /** Gives back room below the end of the view. True when the room shrank. */
  readonly relax: (content: HTMLElement, viewEndPx: number) => boolean;
  /**
   * The view resized: the room it stood on resizes with it, like an anchored turn's reserve.
   * With `keepView`, a view that grows gets that room even when it stood on none, so its offset
   * holds. Returns how far the room grew, which is neither content growth nor a move of the view.
   */
  readonly resize: (content: HTMLElement, viewportShrinkPx: number, keepView: boolean) => number;
  /** Layout changed: content or a reserve that reaches the view's end spends the room. */
  readonly fill: (content: HTMLElement, observedHeightPx?: number) => void;
  readonly clear: (content: HTMLElement | null) => void;
  /** The blank room under the content now, which the view can reach without moving the content. */
  readonly heldPx: () => number;
}

// A write that changes nothing would still wake the observers that settle each layout change.
const setFloor = (content: HTMLElement, px: number | null) => {
  const floor = px === null ? "" : `${px}px`;
  if (content.style.minHeight === floor) return;
  content.style.minHeight = floor;
  // An explicit minimum replaces a flex item's automatic one, which would let it shrink.
  content.style.flexShrink = px === null ? "" : "0";
};

export const bottomPaddingOf = (el: Element) =>
  Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;

/** How far below the content's top an anchored reserve reaches, as content would. */
const reserveReachPx = (content: HTMLElement) => {
  const topPx = content.getBoundingClientRect().top;
  const reaches = markedIn("reserve", content).map(
    (el) => el.getBoundingClientRect().bottom - bottomPaddingOf(el) - topPx,
  );

  return Math.max(0, ...reaches);
};

const isQuiet = (content: HTMLElement) => {
  for (const el of marked.quiet) {
    if (content.contains(el)) return true;
  }

  return false;
};

export const makeEndRoom = (
  nextFrame: (callback: () => void) => void = (callback) => requestAnimationFrame(callback),
): EndRoom => {
  let roomPx = 0;
  let held: EndHold | null = null;
  let leavingQuietly = 0;
  let flowPx: number | null = null;
  /** Room a send's grown view stands on, kept until new content arrives to fill it. */
  let covering = false;
  let followedPx: number | null = null;
  /** Room a followed row left by shrinking, which its own next growth spends before the view follows. */
  let followedRoomPx = 0;
  let drainRun = 0;
  let draining = false;
  let quietSinceMs: number | null = null;
  let quietRun = 0;
  let watchingQuiet = false;

  const writeRoom = (content: HTMLElement, px: number) => {
    const next = px > ROUNDING_PX ? px : 0;
    if (Math.abs(next - roomPx) < ROUNDING_PX) return false;
    roomPx = next;
    content.style.paddingBottom = next > 0 ? `${next}px` : "";
    return true;
  };

  const flowOf = (content: HTMLElement) => content.getBoundingClientRect().height - roomPx;

  /** Room that keeps the content reaching `endPx`: none once a reserve reaches it instead. */
  const roomTo = (content: HTMLElement, endPx: number) => {
    const flowRoomPx = endPx - flowOf(content);
    if (flowRoomPx <= ROUNDING_PX) return 0;
    return reserveReachPx(content) >= endPx - ROUNDING_PX ? 0 : flowRoomPx;
  };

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
        quietSinceMs = null;
        return;
      }
      const nowMs = performance.now();
      const dtMs = lastMs === null ? FRAME_MS : Math.min(MAX_FRAME_MS, nowMs - lastMs);
      lastMs = nowMs;
      const sprung = stepSpring({ offset: roomPx, velocity }, dtMs);
      const capPx = (MAX_DRAIN_STEP_PX * Math.min(dtMs, FRAME_MS)) / FRAME_MS;
      velocity = sprung.velocity;
      const nextPx = Math.max(sprung.offset, roomPx - capPx);
      writeRoom(content, Math.max(0, Math.min(roomPx - MIN_DRAIN_STEP_PX, nextPx)));
      if (roomPx > 0) nextFrame(step);
      else draining = false;
    };
    nextFrame(step);
  };

  const drain = (content: HTMLElement) => {
    if (held !== null || covering || leavingQuietly > 0 || roomPx === 0 || draining) return;
    if (!prefersSmooth()) {
      writeRoom(content, 0);
      return;
    }
    stopDrain();
    draining = true;
    easeOut(content);
  };

  const stopWatchingQuiet = () => {
    quietRun += 1;
    quietSinceMs = null;
    watchingQuiet = false;
  };

  // Checks every frame, so a quiet that breaks and returns without any layout change still restarts.
  const watchQuiet = (content: HTMLElement) => {
    if (watchingQuiet) return;
    watchingQuiet = true;
    const run = quietRun;
    const step = () => {
      if (run !== quietRun) return;
      if (!isQuiet(content)) {
        stopWatchingQuiet();
        return;
      }
      if (performance.now() - (quietSinceMs ?? 0) < quietSettleMs()) {
        nextFrame(step);
        return;
      }
      watchingQuiet = false;
      drain(content);
    };
    nextFrame(step);
  };

  /** True once the end has stayed quiet long enough to count as settled; starts the clock if not. */
  const settledQuiet = (content: HTMLElement) => {
    if (!isQuiet(content)) {
      stopWatchingQuiet();
      return false;
    }
    quietSinceMs ??= performance.now();
    if (performance.now() - quietSinceMs >= quietSettleMs()) return true;
    watchQuiet(content);
    return false;
  };

  // Measuring without the floor clamps the offset for a moment, so it is put back before paint.
  const settleHold = (content: HTMLElement, scroller: HTMLElement, hold: EndHold) => {
    held = null;
    const topPx = scroller.scrollTop;
    const followedNowPx = followedHeightPx(content);
    const shrankPx = Math.max(0, (followedPx ?? followedNowPx) - followedNowPx);
    followedPx = followedNowPx;
    setFloor(content, null);
    writeRoom(content, roomTo(content, hold.floorPx));
    // That row grows back into the room it left instead of pushing the view further down.
    followedRoomPx = Math.min(roomPx, followedRoomPx + shrankPx);
    flowPx = flowOf(content);
    scroller.scrollTop = topPx;
    if (settledQuiet(content)) drain(content);
  };

  return {
    heldPx: () => roomPx,
    hold: (content, scroller) => {
      stopDrain();
      if (settledQuiet(content)) {
        leavingQuietly += 1;
        let open = true;
        // Lands with the removal, so a view that moves at once moves in that one commit.
        return () => {
          if (!open) return;
          open = false;
          leavingQuietly -= 1;
          if (settledQuiet(content)) drain(content);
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
      stopWatchingQuiet();
      const slackPx = content.getBoundingClientRect().bottom - viewEndPx;
      const relaxed = writeRoom(content, relaxedRoomPx(roomPx, slackPx));
      if (relaxed) covering = false;
      return relaxed;
    },
    resize: (content, viewportShrinkPx, keepView) => {
      if (held !== null) {
        held.floorPx -= viewportShrinkPx;
        setFloor(content, held.floorPx);
        return -viewportShrinkPx;
      }
      const beforePx = roomPx;
      const covers = keepView && viewportShrinkPx < 0;
      if (roomPx > 0 || covers) writeRoom(content, roomPx - viewportShrinkPx);
      if (covers) covering = true;
      return roomPx - beforePx;
    },
    fill: (content, observedHeightPx) => {
      if (held !== null) return;
      if (roomPx === 0 && !covering && followedRoomPx === 0 && marked.followed.size === 0) {
        if (observedHeightPx !== undefined) flowPx = observedHeightPx;
        followedPx = 0;
        if (isQuiet(content)) quietSinceMs ??= performance.now();
        else stopWatchingQuiet();
        return;
      }
      followedRoomPx = Math.min(followedRoomPx, roomPx);
      const nextFollowedPx = marked.followed.size === 0 ? 0 : followedHeightPx(content);
      const followedGrowthPx = Math.max(0, nextFollowedPx - (followedPx ?? nextFollowedPx));
      followedPx = nextFollowedPx;
      const spendingPx = Math.min(followedRoomPx, followedGrowthPx);
      followedRoomPx -= spendingPx;
      const beforeFlowPx =
        observedHeightPx !== undefined ? observedHeightPx - roomPx : flowOf(content);
      if (flowPx !== null && beforeFlowPx > flowPx + ROUNDING_PX) covering = false;
      let nextFlowPx = beforeFlowPx;
      if (roomPx > 0 && flowPx !== null) {
        const targetEndPx = flowPx + followedGrowthPx + roomPx - spendingPx;
        const flowRoomPx = targetEndPx - beforeFlowPx;
        const nextRoomPx =
          flowRoomPx <= ROUNDING_PX || reserveReachPx(content) >= targetEndPx - ROUNDING_PX
            ? 0
            : flowRoomPx;
        if (writeRoom(content, Math.min(roomPx, nextRoomPx))) {
          nextFlowPx = flowOf(content);
        }
      }
      flowPx = nextFlowPx;
      if (roomPx > 0) {
        if (settledQuiet(content)) drain(content);
      } else if (isQuiet(content)) {
        quietSinceMs ??= performance.now();
      } else {
        stopWatchingQuiet();
      }
    },
    clear: (content) => {
      stopDrain();
      stopWatchingQuiet();
      if (content !== null) {
        setFloor(content, null);
        if (content.style.paddingBottom !== "") content.style.paddingBottom = "";
      }
      roomPx = 0;
      covering = false;
      held = null;
      flowPx = null;
      followedPx = null;
      followedRoomPx = 0;
      leavingQuietly = 0;
    },
  };
};
