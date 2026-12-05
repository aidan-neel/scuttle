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
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { BOT_GUTTER_AVATAR } from "@/components/thread/botGutter.ts";
import { crossfade, fadeAway } from "@/lib/motion.ts";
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
}

const FACE_PX = 24;

const slotOf = (column: HTMLElement) => column.querySelector(`[${LEAD_SLOT}]`);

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

const scrollerOf = (node: HTMLElement): HTMLElement | null => {
  for (let up = node.parentElement; up !== null; up = up.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  }
  return null;
};

/** The column and everything laid out above the slot: any of them resizing moves the slot. */
const watchAbove = (observer: ResizeObserver, column: HTMLElement) => {
  observer.disconnect();
  observer.observe(column);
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

const between = (from: Point, to: Point, progress: number): Point => ({
  x: from.x + (to.x - from.x) * progress,
  y: from.y + (to.y - from.y) * progress,
});

const columnOf = (face: HTMLElement | null) => face?.parentElement ?? null;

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

/**
 * The Lead's one gutter face, placed as a direct child of the reading column. Replies and the live
 * tail only mark a slot, and this single element glides between slots, so a handoff never
 * unmounts, clips or fades the face. It follows its slot whenever anything above it resizes and
 * as soon as a DOM change that can move the slot settles, before a frame can show it stale, and
 * every frame while it flies. Under reduced motion it never glides: a copy holds the old spot and
 * fades while the face fades in on its new slot, so the gutter never goes dark.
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
  const face = useRef<HTMLDivElement | null>(null);
  const ghost = useRef<HTMLDivElement | null>(null);
  const opacity = useMotionValue(1);
  const ghostOpacity = useMotionValue(0);
  const placed = useRef<Point | null>(null);
  const flight = useRef<Flight | null>(null);
  const observer = useRef<ResizeObserver | null>(null);

  const follow = () => {
    const node = face.current;
    const host = columnOf(node);
    const to = host === null ? null : slotIn(host);
    if (node === null || to === null) {
      if (placed.current !== null) animate(opacity, 0, crossfade);
      else {
        // Motion paints a value on its next frame; a face with nowhere to sit hides before that.
        opacity.jump(0);
        if (node !== null) node.style.opacity = "0";
      }
      placed.current = null;
      return;
    }

    if (placed.current === null && opacity.get() < 1) animate(opacity, 1, crossfade);
    const shown =
      flight.current === null
        ? to
        : between(flight.current.from, to, flight.current.progress.get());
    placed.current = shown;
    placeAt(node, shown);
  };

  useLayoutEffect(() => {
    const node = face.current;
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
      const changes = records.filter(movesSlot(host, [node, ghost.current]));
      if (changes.length === 0) return;
      if (changes.some((record) => record.type === "childList")) watchAbove(watcher, host);
      follow();
    });
    settler.observe(host, { subtree: true, childList: true, attributeFilter: ["style", "class"] });

    return () => {
      watcher.disconnect();
      settler.disconnect();
      flight.current?.run.stop();
      opacity.stop();
      ghostOpacity.stop();
    };
  }, []);

  useLayoutEffect(() => {
    const node = face.current;
    const host = columnOf(node);
    if (host !== null && observer.current !== null) watchAbove(observer.current, host);
    const placedAt = placed.current;
    const to = host === null ? null : slotIn(host);
    flight.current?.run.stop();
    flight.current = null;
    if (node === null || host === null || placedAt === null || to === null) {
      follow();
      return;
    }

    if (reduced) {
      if (Math.hypot(to.x - placedAt.x, to.y - placedAt.y) < 0.5) {
        follow();
        return;
      }
      const copy = ghost.current;
      const shown = opacity.get();
      // A copy still fading from an earlier hand-off keeps fading where it is.
      if (copy !== null && shown >= ghostOpacity.get()) {
        placeAt(copy, placedAt);
        ghostOpacity.jump(shown);
        copy.style.opacity = String(shown);
        animate(ghostOpacity, 0, fadeAway);
        opacity.jump(0);
        node.style.opacity = "0";
      }
      follow();
      animate(opacity, 1, crossfade);
      return;
    }

    const scroller = scrollerOf(host);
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
    flight.current = { from, progress, run };
    frame.postRender(follow, true);
    void run.then(() => {
      if (flight.current?.run !== run) return;
      flight.current = null;
      cancelFrame(follow);
      follow();
    });

    return () => cancelFrame(follow);
  }, [slotKey]);

  // `transition-none`: reduced motion's global transition rule would place the face a frame late.
  return (
    <>
      <motion.div
        ref={face}
        data-bot-gutter=""
        aria-hidden
        style={{ opacity }}
        className={cn(BOT_GUTTER_AVATAR, "top-0 left-0 transition-none")}
      >
        {children}
      </motion.div>
      {reduced && (
        <motion.div
          ref={ghost}
          data-bot-gutter=""
          aria-hidden
          style={{ opacity: ghostOpacity }}
          className={cn(BOT_GUTTER_AVATAR, "top-0 left-0 transition-none")}
        >
          {children}
        </motion.div>
      )}
    </>
  );
}
