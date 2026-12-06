import {
  type AnimationPlaybackControls,
  animate,
  cancelFrame,
  frame,
  type MotionValue,
  motion,
  motionValue,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { BOT_GUTTER_AVATAR } from "@/components/thread/botGutter.ts";
import { COLUMN_REWRAPPED } from "@/components/thread/crew/columnRewrap.ts";
import { crossfade, fadeAway } from "@/lib/motion.ts";
import { clipBottom, scrollerOf } from "@/lib/revealReach.ts";
import { cn } from "@/lib/utils.ts";

/** Replies and the live tail mark where the Lead's gutter face belongs with this attribute. */
const LEAD_SLOT = "data-lead-slot";

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Flight {
  readonly from: Point;
  readonly progress: MotionValue<number>;
  readonly run: AnimationPlaybackControls;
  readonly scrollTop: number;
}

const FACE_PX = 24;
const CROSS_WAIT_MS = 600;
const SCROLL_QUIET_MS = 100;
const AGAINST_PX = 4;

const slotOf = (column: HTMLElement) => column.querySelector<HTMLElement>(`[${LEAD_SLOT}]`);

/** A box between the slot and the column, such as a turn still opening, clips the slot away. */
const slotClipped = (column: HTMLElement) => {
  const slot = slotOf(column);
  if (slot === null) return false;

  return clipBottom(slot, column) < slot.getBoundingClientRect().top + FACE_PX;
};

const slotIn = (column: HTMLElement): Point | null => {
  const slot = slotOf(column);
  if (slot === null) return null;
  const at = slot.getBoundingClientRect();
  const origin = column.getBoundingClientRect();
  return { x: at.left - origin.left, y: at.top - origin.top };
};

/** Longer trips ease a little longer, within the quick range the rest of the view moves in. */
export const flightFor = (distance: number) =>
  ({
    type: "spring",
    visualDuration: Math.min(0.32, Math.max(0.2, distance / 1100)),
    bounce: 0,
  }) as const;

/**
 * Where a flight starts: a face that sits off screen enters from just past the visible edge, so a
 * hop from the top of a long reply never sweeps the whole reply. Coordinates are the column's.
 */
export const flightStart = (
  from: number,
  to: number,
  view: { readonly top: number; readonly bottom: number },
): number => {
  if (from < view.top - FACE_PX) return Math.min(Math.max(from, view.top - FACE_PX), to);
  if (from > view.bottom) return Math.max(Math.min(from, view.bottom), to);
  return from;
};

/**
 * The column, everything laid out above the slot, and the centred text a "beside" slot hangs off:
 * any of them resizing moves the slot, and that text widens as its clock ticks.
 */
const watchAbove = (observer: ResizeObserver, column: HTMLElement) => {
  observer.disconnect();
  observer.observe(column);
  const slot = slotOf(column);
  const anchor = slot?.getAttribute(LEAD_SLOT) === "beside" ? slot.parentElement : null;
  if (anchor !== null) observer.observe(anchor);
  for (let node = slotOf(column); node !== null && node !== column; node = node.parentElement) {
    for (
      let above = node.previousElementSibling;
      above !== null;
      above = above.previousElementSibling
    ) {
      observer.observe(above);
    }
  }
};

/**
 * Whether a scroll carries a flying face back against its flight: scrolling on lifts the face
 * on screen while it flies down the column, and scrolling back lowers it while it flies up.
 */
export const scrollsAgainst = (flightPx: number, scrolledPx: number) =>
  Math.sign(flightPx) === Math.sign(scrolledPx) && Math.abs(scrolledPx) >= AGAINST_PX;

const scrolledAgainst = (flight: Flight, to: Point, host: HTMLElement | null) => {
  const scroller = host === null ? null : scrollerOf(host);
  return (
    scroller !== null && scrollsAgainst(to.y - flight.from.y, scroller.scrollTop - flight.scrollTop)
  );
};

const between = (from: Point, to: Point, progress: number): Point => ({
  x: from.x + (to.x - from.x) * progress,
  y: from.y + (to.y - from.y) * progress,
});

const GUTTER_LAYER = "data-gutter-layer";

const columnOf = (face: HTMLElement | null) =>
  face?.closest<HTMLElement>(`[${GUTTER_LAYER}]`)?.parentElement ?? null;

const placeAt = (node: HTMLElement, at: Point) => {
  const transform = `translate(${at.x}px, ${at.y}px)`;
  if (node.style.transform !== transform) node.style.transform = transform;
};

/**
 * A change that can move the slot: one in a box laid out before it or around it. A reply that
 * streams in under the slot, or the face itself, never moves it.
 */
const movesSlot = (column: HTMLElement, faces: ReadonlyArray<HTMLElement | null>) => {
  const slot = slotOf(column);
  return ({ target }: MutationRecord) => {
    if (faces.some((face) => face?.contains(target) === true)) return false;
    if (slot === null || target.contains(slot)) return true;
    return (target.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  };
};

interface Layer {
  readonly node: RefObject<HTMLDivElement | null>;
  readonly opacity: MotionValue<number>;
}

/**
 * The Lead's one gutter face, placed as a direct child of the reading column. Replies and the live
 * tail only mark a slot, and this single element glides between slots, so a handoff never
 * unmounts, clips or fades the face. It follows its slot whenever anything above it resizes, the
 * column rewraps, or a DOM change that can move the slot settles, before a frame can show it
 * stale, and every frame while it flies. A slot that goes missing keeps the face on its last spot
 * for two frames, so a slot that returns in a later commit is a hand-off, not a fade out and back.
 * Under reduced motion it never glides: the face fades where it sits while its twin fades in on the
 * new slot and is the face from then on, so neither one ever lights or goes dark in a single frame.
 * A hand-off that starts or runs while the transcript scrolls crosses over the same way, since a
 * glide there sails against the scroll and reads as the face going one way and coming back.
 */
export function LeadGutterFace({
  slotKey,
  children,
}: {
  /** Changes whenever the slot moves to another reply or to the tail. */
  readonly slotKey: string;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion() === true;
  const first: Layer = { node: useRef<HTMLDivElement | null>(null), opacity: useMotionValue(1) };
  const second: Layer = { node: useRef<HTMLDivElement | null>(null), opacity: useMotionValue(0) };
  const lead = useRef<0 | 1>(0);
  const placed = useRef<Point | null>(null);
  const hold = useRef<number | null>(null);
  const flight = useRef<Flight | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const crossing = useRef<number | null>(null);
  const lastScroll = useRef({ at: Number.NEGATIVE_INFINITY, by: 0 });

  const face = () => (lead.current === 0 ? first : second);
  const twin = () => (lead.current === 0 ? second : first);

  const hide = ({ node, opacity }: Layer) => {
    // Motion paints a value on its next frame; a layer that must vanish now hides before that.
    opacity.jump(0);
    if (node.current !== null) node.current.style.opacity = "0";
  };

  // A twin brighter than the face, still fading from an earlier hand-off, keeps fading where it is;
  // only the dim face moves.
  const cross = (to: Point) => {
    const leaving = face();
    const arriving = twin();
    const from = placed.current;
    placed.current = to;
    if (leaving.node.current === null) return;
    const swaps =
      arriving.node.current !== null &&
      from !== null &&
      leaving.opacity.get() > arriving.opacity.get();
    if (swaps) {
      lead.current = lead.current === 0 ? 1 : 0;
      animate(leaving.opacity, 0, fadeAway);
    }
    const landing = face();
    if (landing.node.current !== null) placeAt(landing.node.current, to);
    animate(landing.opacity, 1, crossfade);
  };

  const endCross = () => {
    if (crossing.current !== null) cancelAnimationFrame(crossing.current);
    crossing.current = null;
  };

  // The swap waits for the next frame, out of the commit that moved the slot, whose length is
  // whatever else that commit renders, and while a turn still opening clips the slot away. Until
  // then the face stays lit where it sits.
  const crossTo = (since = performance.now()) => {
    endCross();
    crossing.current = requestAnimationFrame(() => {
      crossing.current = null;
      const host = columnOf(face().node.current);
      const to = host === null ? null : slotIn(host);
      if (host === null || to === null) {
        lose();
        return;
      }
      if (slotClipped(host) && performance.now() - since < CROSS_WAIT_MS) crossTo(since);
      else cross(to);
    });
  };

  const endHold = () => {
    if (hold.current !== null) cancelAnimationFrame(hold.current);
    hold.current = null;
  };

  const follow = () => {
    if (crossing.current !== null) return;
    const node = face().node.current;
    const host = columnOf(node);
    const to = host === null ? null : slotIn(host);
    if (node === null || to === null) {
      lose();
      return;
    }

    const flying = flight.current;
    if (flying !== null && scrolledAgainst(flying, to, host)) {
      flying.run.stop();
      flight.current = null;
      cancelFrame(follow);
      crossTo();
      return;
    }

    const held = hold.current !== null;
    endHold();
    const from = placed.current;
    if (held && from !== null && Math.hypot(to.x - from.x, to.y - from.y) >= 0.5) {
      handOff(to);
      return;
    }
    if (from === null && face().opacity.get() < 1) animate(face().opacity, 1, crossfade);
    const shown =
      flight.current === null
        ? to
        : between(flight.current.from, to, flight.current.progress.get());
    placed.current = shown;
    placeAt(node, shown);
  };

  const lose = () => {
    if (placed.current === null) {
      if (!face().opacity.isAnimating()) hide(face());
      return;
    }
    if (hold.current !== null) return;
    hold.current = requestAnimationFrame(() => {
      hold.current = requestAnimationFrame(() => {
        hold.current = null;
        const host = columnOf(face().node.current);
        if (host !== null && slotIn(host) !== null) {
          follow();
          return;
        }
        placed.current = null;
        animate(face().opacity, 0, crossfade);
      });
    });
  };

  const handOff = (to: Point) => {
    const host = columnOf(face().node.current);
    const placedAt = placed.current;
    flight.current?.run.stop();
    flight.current = null;
    cancelFrame(follow);
    if (host === null || placedAt === null) {
      follow();
      return;
    }
    const scroller = scrollerOf(host);
    const scrolling = performance.now() - lastScroll.current.at < SCROLL_QUIET_MS;
    const against = scrolling && Math.sign(to.y - placedAt.y) === Math.sign(lastScroll.current.by);
    if (reduced || against) {
      if (Math.hypot(to.x - placedAt.x, to.y - placedAt.y) < 0.5) follow();
      else crossTo();
      return;
    }

    const origin = host.getBoundingClientRect().top;
    const view = scroller?.getBoundingClientRect() ?? { top: -Infinity, bottom: Infinity };
    const from = {
      x: placedAt.x,
      y: flightStart(placedAt.y, to.y, { top: view.top - origin, bottom: view.bottom - origin }),
    };
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (distance < 0.5) {
      follow();
      return;
    }

    const progress = motionValue(0);
    const run = animate(progress, 1, flightFor(distance));
    flight.current = { from, progress, run, scrollTop: scroller?.scrollTop ?? 0 };
    frame.postRender(follow, true);
    void run.then(() => {
      if (flight.current?.run !== run) return;
      flight.current = null;
      cancelFrame(follow);
      follow();
    });
  };

  useLayoutEffect(() => {
    const node = first.node.current;
    const host = columnOf(node);
    if (node === null || host === null) return;
    let columnWidth = -1;
    // The column grows with every streamed line; only a new width can rewrap the rows above.
    const watcher = new ResizeObserver((entries) => {
      let moved = false;
      for (const entry of entries) {
        if (entry.target !== host || entry.contentRect.width !== columnWidth) moved = true;
        if (entry.target === host) columnWidth = entry.contentRect.width;
      }
      if (moved) follow();
    });
    observer.current = watcher;
    const settler = new MutationObserver((records) => {
      const changes = records.filter(movesSlot(host, [node, second.node.current]));
      if (changes.length === 0) return;
      if (changes.some((record) => record.type === "childList")) watchAbove(watcher, host);
      follow();
    });
    settler.observe(host, { subtree: true, childList: true, attributeFilter: ["style", "class"] });
    host.addEventListener(COLUMN_REWRAPPED, follow);
    const scroller = scrollerOf(host);
    let scrollTop = scroller?.scrollTop ?? 0;
    const noteScroll = () => {
      const top = scroller?.scrollTop ?? 0;
      lastScroll.current = { at: performance.now(), by: top - scrollTop };
      scrollTop = top;
    };
    scroller?.addEventListener("scroll", noteScroll, { passive: true });

    return () => {
      scroller?.removeEventListener("scroll", noteScroll);
      watcher.disconnect();
      settler.disconnect();
      host.removeEventListener(COLUMN_REWRAPPED, follow);
      endHold();
      endCross();
      flight.current?.run.stop();
      first.opacity.stop();
      second.opacity.stop();
    };
  }, []);

  useLayoutEffect(() => {
    const host = columnOf(face().node.current);
    if (host !== null && observer.current !== null) watchAbove(observer.current, host);
    const to = host === null ? null : slotIn(host);
    endHold();
    if (to === null) {
      flight.current?.run.stop();
      flight.current = null;
      follow();
    } else {
      handOff(to);
    }

    return () => cancelFrame(follow);
  }, [slotKey]);

  // `transition-none`: reduced motion's global transition rule would place the face a frame late.
  // The layer clips only at the column's end, so a face waiting beside a turn that is still opening
  // neither shows past it nor stretches the scroll range a follow eases into. Its top reaches far
  // above the column and its left edge out over the gutter, and the faces start back at the
  // column's top left. WebKit clips a box that clips one axis on both, so a face left of the layer
  // would never paint.
  return (
    <div
      {...{ [GUTTER_LAYER]: "" }}
      aria-hidden
      className="pointer-events-none absolute right-0 -left-9 -top-[100vh] bottom-0 overflow-y-clip"
    >
      <motion.div
        ref={first.node}
        data-bot-gutter=""
        aria-hidden
        style={{ opacity: first.opacity }}
        className={cn(BOT_GUTTER_AVATAR, "top-[100vh] left-9 transition-none")}
      >
        {children}
      </motion.div>
      <motion.div
        ref={second.node}
        data-bot-gutter=""
        aria-hidden
        style={{ opacity: second.opacity }}
        className={cn(BOT_GUTTER_AVATAR, "top-[100vh] left-9 transition-none")}
      >
        {children}
      </motion.div>
    </div>
  );
}
