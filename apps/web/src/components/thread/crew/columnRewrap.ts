import { type AnimationPlaybackControls, animate, type MotionValue } from "motion/react";
import { crossfade, spring } from "@/lib/motion.ts";

const COLUMN_WIDTH = "--container-composer";
const COMPOSER_DOCK = ".composer-dock";
const CONTROLS = 'button, input, textarea, select, [role="button"]';
const REWRAP_AT = 0.5;
const REWRAP_OPACITY = 0.6;
const FLIP_MS = 1000;
// Send/Stop travels the column's shift plus its narrowing, about twice the rail's own distance,
// so the column takes a longer curve than the rail to keep it under 40px a frame.
const GLIDE = { ...spring.sidebar, visualDuration: 0.24 };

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

/** Holds every transcript control where it was across `rewrap`, as paused offsets to play down. */
const holdControls = (content: HTMLElement, dock: HTMLElement | null, rewrap: () => void) => {
  const controls = [...content.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (control) => dock?.contains(control) !== true,
  );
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
 * Keeps every scrolled box's offset across `rewrap`. Rewrapped rows lay out shorter until their
 * own height springs pin the heights they had, so Chromium would clamp a transcript resting at
 * its end and drop every row by the difference for a frame. Each scrolled box's rows keep their
 * height as a floor until the next frame, when the springs hold it.
 */
const keepScroll = (content: HTMLElement, rewrap: () => void) => {
  const floors = [...content.querySelectorAll<HTMLElement>("*")]
    .filter((box) => box.scrollTop > 0)
    .flatMap((box) => [...box.children])
    .filter((row) => row instanceof HTMLElement)
    .map((row) => [row, row.style.minHeight, row.getBoundingClientRect().height] as const);
  for (const [row, , px] of floors) row.style.minHeight = `${px}px`;
  rewrap();
  if (floors.length === 0) return;

  requestAnimationFrame(() => {
    for (const [row, minHeight, px] of floors) {
      if (row.style.minHeight === `${px}px`) row.style.minHeight = minHeight;
    }
  });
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
  let unfade: AnimationPlaybackControls | null = hold === 0 ? animate(fade, 1, crossfade) : null;

  const xAt = (p: number) =>
    from + (target.rest - hold - from) * p + (wrappedAt === null ? 0 : hold);
  const rewrap = (p: number) => {
    content.style.transform = `translateX(${xAt(p)}px)`;
    keepScroll(content, () => {
      holds = holdControls(content, dock, () => {
        wrappedAt = p;
        state.column = target.column;
        capColumn(content, target.column, target.full);
        content.style.transform = `translateX(${xAt(p)}px)`;
      });
    });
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
  };
  const release = () => {
    for (const control of holds) control.cancel();
    holds = [];
  };

  const glide = animate(0, 1, {
    ...GLIDE,
    onUpdate: frame,
    onComplete: () => {
      release();
      releaseDock(content, state);
      x.set(target.rest);
    },
  });

  return () => {
    glide.stop();
    unfade?.stop();
    release();
  };
}
