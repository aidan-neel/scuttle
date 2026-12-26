import { type AnimationPlaybackControls, animate, type MotionValue } from "motion/react";
import { crossfade, spring } from "@/lib/motion.ts";
import { outermostOf } from "./nesting.ts";
import { holdReader } from "./readerHold.ts";

const COLUMN_WIDTH = "--container-composer";
const COMPOSER_DOCK = ".composer-dock";
const HEADER = "[data-crew-rail-header]";
const CONTROLS = 'button, input, textarea, select, [role="button"], .pointer-events-auto';
const REWRAP_AT = 0.5;
const REWRAP_OPACITY = 0.6;
const FLIP_MS = 1000;

/** The reading column as it is drawn: the transcript's width cap and the composer's glide width. */
export interface ColumnState {
  column: number;
  dock: number | null;
}

export interface ColumnTarget {
  readonly rest: number;
  readonly column: number;
  readonly full: number;
}

export const capColumn = (content: HTMLElement, column: number, full: number) => {
  if (column < full) content.style.setProperty(COLUMN_WIDTH, `${column}px`);
  else content.style.removeProperty(COLUMN_WIDTH);
};

/** Sizes the composer apart from the transcript while keeping the transcript's left edge. */
const sizeDock = (dock: HTMLElement | null, width: number | null, column: number) => {
  if (dock === null) return;
  if (width === null) {
    dock.style.removeProperty(COLUMN_WIDTH);
    dock.style.removeProperty("translate");
    return;
  }
  dock.style.setProperty(COLUMN_WIDTH, `${width}px`);
  dock.style.translate = `${(width - column) / 2}px`;
};

export const releaseDock = (content: HTMLElement, state: ColumnState) => {
  state.dock = null;
  sizeDock(content.querySelector<HTMLElement>(COMPOSER_DOCK), null, state.column);
};

/**
 * Holds every transcript control, and every chip floating over the transcript, where it was across
 * `rewrap`, as paused offsets to play down. A control inside another moves with it, and the header
 * does not slide with the conversation, so its controls need no holding.
 */
const holdControls = (content: HTMLElement, dock: HTMLElement | null, rewrap: () => void) => {
  const found = [...content.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (control) => dock?.contains(control) !== true && control.closest(HEADER) === null,
  );
  const controls = outermostOf(found);
  const before = controls.map((control) => control.getBoundingClientRect().left);
  rewrap();

  return controls.flatMap((control, i) => {
    const dx = (before[i] ?? 0) - control.getBoundingClientRect().left;
    if (Math.abs(dx) < 1) return [];
    const hold = control.animate([{ translate: `${dx}px 0` }, { translate: "0 0" }], {
      duration: FLIP_MS,
      fill: "both",
      composite: "add",
    });
    hold.pause();
    return [hold];
  });
};

/**
 * Lands a rewrap in the commit that makes it, for reduced motion. A transcript resting at its end
 * is put back at its end, and one partway up keeps the reader's row where it was, so no row shifts
 * for a frame before the scroll catches up.
 */
export const rewrapAtOnce = (content: HTMLElement, rewrap: () => void) => {
  const reader = holdReader(content);
  rewrap();
  reader.startAtOnce();
};

/**
 * Moves the reading column to `target` along one spring, alongside the rail. The transcript
 * rewraps once, mid-slide, while the conversation is dimmed, and its left edge never jumps:
 * controls the rewrap would throw sideways start where they were and ease home, and the
 * composer eases its own width instead of rewrapping, so Send/Stop glides.
 */
export function glideColumn(
  content: HTMLElement,
  x: MotionValue<number>,
  fade: MotionValue<number>,
  state: ColumnState,
  from: number,
  target: ColumnTarget,
) {
  const dock = content.querySelector<HTMLElement>(COMPOSER_DOCK);
  const dockFrom = state.dock ?? state.column;
  const fadeFrom = fade.get();
  const hold = (target.column - state.column) / 2;
  let wrappedAt = hold === 0 ? 0 : null;
  let holds: ReadonlyArray<Animation> = [];
  let reader: ReturnType<typeof holdReader> | null = null;
  let unfade: AnimationPlaybackControls | null = hold === 0 ? animate(fade, 1, crossfade) : null;

  const xAt = (p: number) =>
    from + (target.rest - hold - from) * p + (wrappedAt === null ? 0 : hold);
  const rewrap = (p: number) => {
    content.style.transform = `translateX(${xAt(p)}px)`;
    reader = holdReader(content);
    holds = holdControls(content, dock, () => {
      wrappedAt = p;
      state.column = target.column;
      capColumn(content, target.column, target.full);
      content.style.transform = `translateX(${xAt(p)}px)`;
    });
    reader.start();
    fade.set(REWRAP_OPACITY);
    unfade = animate(fade, 1, crossfade);
  };
  const frame = (p: number) => {
    if (wrappedAt === null && p >= REWRAP_AT) rewrap(p);
    if (wrappedAt === null) {
      fade.set(fadeFrom + (REWRAP_OPACITY - fadeFrom) * Math.min(1, p / REWRAP_AT));
    }
    const width = dockFrom + (target.column - dockFrom) * p;
    state.dock = width;
    sizeDock(dock, width, state.column);
    x.set(xAt(p));
    const settled = wrappedAt === null || wrappedAt >= 1 ? 1 : (p - wrappedAt) / (1 - wrappedAt);
    for (const control of holds) control.currentTime = Math.min(1, settled) * FLIP_MS;
    reader?.ease(settled);
  };
  const release = () => {
    for (const control of holds) control.cancel();
    holds = [];
  };

  // Stopping a glide that is due to end makes motion complete it, after the next one has started.
  let stopped = false;
  const glide = animate(0, 1, {
    ...spring.rail,
    onUpdate: frame,
    onComplete: () => {
      if (stopped) return;
      release();
      reader?.ease(1);
      releaseDock(content, state);
      x.set(target.rest);
    },
  });

  return () => {
    stopped = true;
    glide.stop();
    unfade?.stop();
    release();
    reader?.stop();
  };
}
