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
import { COLUMN_REWRAPPED } from "@/components/thread/crew/columnRewrap.ts";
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

interface Layer {
  readonly node: HTMLDivElement | null;
  readonly opacity: MotionValue<number>;
}

/**
 * The Lead's one gutter face, placed as a direct child of the reading column. Replies and the live
 * tail only mark a slot, and this single element glides between slots, so a handoff never
 * unmounts, clips or fades the face. It follows its slot whenever anything above it resizes, the
 * column rewraps, or a DOM change that can move the slot settles, before a frame can show it
 * stale, and every frame while it flies. A slot that goes missing keeps the face on its last spot
 * for two frames, so a slot that returns in a later commit is a hand-off, not a fade out and back.
 * Under reduced motion it never glides: the lit layer stays and fades where it sits while a second
 * layer fades in on the new slot, and once both settle the first layer takes the face back.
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
  const faceNode = useRef<HTMLDivElement | null>(null);
  const copyNode = useRef<HTMLDivElement | null>(null);
  const faceOpacity = useMotionValue(1);
  const copyOpacity = useMotionValue(0);
  const live = useRef<0 | 1>(0);
  const handOffs = useRef(0);
  const fades = useRef<[AnimationPlaybackControls | null, AnimationPlaybackControls | null]>([
    null,
    null,
  ]);
  const placed = useRef<Point | null>(null);
  const hold = useRef<number | null>(null);
  const flight = useRef<Flight | null>(null);
  const observer = useRef<ResizeObserver | null>(null);

  const layer = (index: 0 | 1): Layer =>
    index === 0
      ? { node: faceNode.current, opacity: faceOpacity }
      : { node: copyNode.current, opacity: copyOpacity };

  const hide = ({ node, opacity }: Layer) => {
    // Motion paints a value on its next frame; a layer that must vanish now hides before that.
    opacity.jump(0);
    if (node !== null) node.style.opacity = "0";
  };

  const settleHome = (handOff: number) => {
    const at = placed.current;
    const face = layer(0);
    const copy = layer(1);
    if (handOff !== handOffs.current || live.current === 0 || at === null) return;
    if (face.node === null || copy.node === null) return;
    placeAt(face.node, at);
    face.opacity.jump(1);
    face.node.style.opacity = "1";
    hide(copy);
    live.current = 0;
  };

  const fade = (index: 0 | 1, to: number, transition: typeof crossfade | typeof fadeAway) => {
    fades.current[index] = animate(layer(index).opacity, to, transition);
  };

  // The first layer takes the face back only after the other has shown fully faded for a frame,
  // so the swap reads as one face standing still, never as a face arriving from where it faded.
  const settleWhenFaded = (handOff: number) => {
    void Promise.all(fades.current).then(() =>
      requestAnimationFrame(() => requestAnimationFrame(() => settleHome(handOff))),
    );
  };

  const crossTo = (to: Point) => {
    const leaving = layer(live.current);
    const next = live.current === 0 ? 1 : 0;
    const arriving = layer(next);
    placed.current = to;
    handOffs.current += 1;
    const handOff = handOffs.current;
    if (leaving.node === null) return;
    // A copy still fading from an earlier hand-off keeps fading where it is; the dim face moves.
    if (arriving.node === null || arriving.opacity.get() > leaving.opacity.get()) {
      placeAt(leaving.node, to);
      fade(live.current, 1, crossfade);
      settleWhenFaded(handOff);
      return;
    }

    hide(arriving);
    placeAt(arriving.node, to);
    fade(live.current, 0, fadeAway);
    fade(next, 1, crossfade);
    live.current = next;
    settleWhenFaded(handOff);
  };

  const endHold = () => {
    if (hold.current !== null) cancelAnimationFrame(hold.current);
    hold.current = null;
  };

  const follow = () => {
    const current = layer(live.current);
    const host = columnOf(faceNode.current);
    const to = host === null ? null : slotIn(host);
    if (current.node === null || to === null) {
      lose();
      return;
    }

    const held = hold.current !== null;
    endHold();
    const from = placed.current;
    if (held && from !== null && Math.hypot(to.x - from.x, to.y - from.y) >= 0.5) {
      handOff(to);
      return;
    }
    if (from === null && current.opacity.get() < 1) animate(current.opacity, 1, crossfade);
    const shown =
      flight.current === null
        ? to
        : between(flight.current.from, to, flight.current.progress.get());
    placed.current = shown;
    placeAt(current.node, shown);
  };

  const lose = () => {
    const current = layer(live.current);
    if (placed.current === null) {
      if (!current.opacity.isAnimating()) hide(current);
      return;
    }
    if (hold.current !== null) return;
    hold.current = requestAnimationFrame(() => {
      hold.current = requestAnimationFrame(() => {
        hold.current = null;
        const host = columnOf(faceNode.current);
        if (host !== null && slotIn(host) !== null) {
          follow();
          return;
        }
        placed.current = null;
        animate(layer(live.current).opacity, 0, crossfade);
      });
    });
  };

  const handOff = (to: Point) => {
    const host = columnOf(faceNode.current);
    const placedAt = placed.current;
    flight.current?.run.stop();
    flight.current = null;
    cancelFrame(follow);
    if (host === null || placedAt === null) {
      follow();
      return;
    }
    if (reduced) {
      if (Math.hypot(to.x - placedAt.x, to.y - placedAt.y) < 0.5) follow();
      else crossTo(to);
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
  };

  useLayoutEffect(() => {
    const node = faceNode.current;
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
      const changes = records.filter(movesSlot(host, [node, copyNode.current]));
      if (changes.length === 0) return;
      if (changes.some((record) => record.type === "childList")) watchAbove(watcher, host);
      follow();
    });
    settler.observe(host, { subtree: true, childList: true, attributeFilter: ["style", "class"] });
    host.addEventListener(COLUMN_REWRAPPED, follow);

    return () => {
      watcher.disconnect();
      settler.disconnect();
      host.removeEventListener(COLUMN_REWRAPPED, follow);
      endHold();
      flight.current?.run.stop();
      faceOpacity.stop();
      copyOpacity.stop();
    };
  }, []);

  useLayoutEffect(() => {
    if (reduced || live.current === 0) return;
    live.current = 0;
    if (placed.current !== null) faceOpacity.jump(1);
  }, [reduced]);

  useLayoutEffect(() => {
    const host = columnOf(faceNode.current);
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
  return (
    <>
      <motion.div
        ref={faceNode}
        data-bot-gutter=""
        aria-hidden
        style={{ opacity: faceOpacity }}
        className={cn(BOT_GUTTER_AVATAR, "top-0 left-0 transition-none")}
      >
        {children}
      </motion.div>
      {reduced && (
        <motion.div
          ref={copyNode}
          data-bot-gutter=""
          aria-hidden
          style={{ opacity: copyOpacity }}
          className={cn(BOT_GUTTER_AVATAR, "top-0 left-0 transition-none")}
        >
          {children}
        </motion.div>
      )}
    </>
  );
}
