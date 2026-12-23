import {
  animate,
  MotionGlobalConfig,
  type MotionValue,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { crossfade, spring } from "@/lib/motion.ts";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import {
  type ColumnState,
  capColumn,
  glideColumn,
  releaseDock,
  rewrapAtOnce,
} from "./columnRewrap.ts";
import { drawDock, placeConversation, RailSlide } from "./railDock.ts";
import { type Placement, placeColumn } from "./railPlacement.ts";

interface Landing {
  readonly open: boolean;
  width: number;
  rest: number;
  docked: number;
}

const settle = (x: MotionValue<number>, content: HTMLElement, offset: number) => {
  x.jump(offset);
  placeConversation(content, offset);
};

/**
 * Opens and closes the rail as one movement. Docked, the conversation takes its new width once
 * and glides to its new centre while its panel's edge follows the rail. Floating, it glides left
 * beside the rail so the rail hides none of it; when the column must narrow too, glideColumn
 * rewraps it mid-slide. Under reduced motion or software rendering it lands in one commit, with
 * the transcript still at its end. Applied at commit, before any frame paints, and again on
 * resize.
 */
export function useReadingColumn(
  area: RefObject<HTMLElement | null>,
  column: RefObject<HTMLElement | null>,
  open: boolean,
) {
  const x = useMotionValue(0);
  const fade = useMotionValue(1);
  const shown = useMotionValue(open ? 1 : 0);
  const carry = useMotionValue(0);
  const reduced = useReducedMotion() === true;
  const software = useSoftwareRenderer();
  const still = reduced || software || MotionGlobalConfig.skipAnimations === true;
  const [slide] = useState(() => new RailSlide(shown));
  const [over, setOver] = useState(false);
  const last = useRef<Landing | null>(null);
  const drawn = useRef<ColumnState | null>(null);
  const stopGlide = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const box = area.current;
    const content = column.current;
    if (box === null || content === null) return;
    let boxWidth = box.clientWidth;
    const observer = new ResizeObserver((entries) => {
      const state = last.current;
      const columnState = drawn.current;
      const boxResized = box.clientWidth !== boxWidth;
      boxWidth = box.clientWidth;
      if (state === null) return;
      const contentEntry = entries.find((entry) => entry.target === content);
      const entryWidth =
        contentEntry?.borderBoxSize?.[0]?.inlineSize ?? contentEntry?.contentRect.width;
      if (columnState === null) {
        if (entryWidth !== undefined && entryWidth > 0) state.width = entryWidth;
        return;
      }
      const docking = slide.active && state.docked > 0;
      // The conversation takes its final width as a docked slide starts. That is not a resize.
      if (docking && !boxResized) return;
      if (docking) slide.land(content, state);

      const observedWidth = docking ? content.offsetWidth : entryWidth;
      const gliding = stopGlide.current !== null || columnState.dock !== null;
      if (!state.open && !gliding && state.rest === 0) {
        if (observedWidth !== undefined) state.width = observedWidth;
        return;
      }
      const centre = state.width / 2 + state.rest + carry.get();
      state.width = observedWidth ?? content.offsetWidth;
      const placed = placeColumn(box, content, state.open);
      setOver(placed.over);
      if (state.open && placed.docked !== state.docked) {
        state.docked = placed.docked;
        drawDock(content, state, 1);
        // Docking or floating mid-resize recentres the column. It eases there from where it was.
        carry.jump(still ? 0 : centre - state.width / 2 - placed.rest);
        animate(carry, 0, spring.rail);
      }
      if (!gliding && placed.column === columnState.column && placed.rest === state.rest) return;
      stopGlide.current?.();
      stopGlide.current = null;
      releaseDock(content, columnState);
      columnState.column = placed.column;
      capColumn(content, placed.column, placed.full);
      fade.jump(1);
      state.rest = placed.rest;
      settle(x, content, placed.rest + carry.get());
    });
    observer.observe(content);
    observer.observe(box);
    const stopCarry = carry.on("change", (offset) => {
      if (last.current !== null) settle(x, content, last.current.rest + offset);
    });

    return () => {
      observer.disconnect();
      stopCarry();
      stopGlide.current?.();
      slide.stop(content);
    };
  }, [area, carry, column, fade, slide, still, x]);

  useLayoutEffect(() => {
    const box = area.current;
    const content = column.current;
    if (box === null || content === null) return;
    const before = last.current;
    if (!open && before === null) {
      last.current = { open, width: still ? 0 : content.offsetWidth, rest: 0, docked: 0 };
      return;
    }
    slide.stop(content);
    const drawnX = x.get();
    carry.jump(0);
    const width = content.offsetWidth;
    const placed = placeColumn(box, content, open);
    setOver(placed.over);
    const { rest } = placed;
    last.current = { open, width, rest, docked: placed.docked };
    stopGlide.current?.();
    stopGlide.current = null;
    const state = drawn.current ?? { column: placed.full, dock: null };
    drawn.current = state;
    if (still || before === null || before.open === open) {
      slide.land(content, last.current);
      const land = () => landColumn(content, state, placed, x, fade);
      if (still) rewrapAtOnce(content, land);
      else land();
      return;
    }

    // A closing rail leaves the width it was docked at, so the panel's edge starts from there.
    const docked = open ? placed.docked : before.docked;
    last.current.docked = docked;
    slide.start(content, { open, docked });
    const beforeWidth =
      before.width > 0 ? before.width : width + (open ? placed.docked : -before.docked);
    const from = drawnX + (beforeWidth - width) / 2;
    settle(x, content, from);
    if (placed.column !== state.column || state.dock !== null) {
      stopGlide.current = glideColumn(content, x, fade, state, from, placed);
      return;
    }
    if (fade.get() < 1) animate(fade, 1, crossfade);
    if (Math.abs(from - rest) >= 1) animate(x, rest, spring.rail);
    else settle(x, content, rest);
  }, [area, carry, column, fade, open, slide, still, x]);

  return { x, fade, shown, over };
}

const landColumn = (
  content: HTMLElement,
  state: ColumnState,
  placed: Placement,
  x: MotionValue<number>,
  fade: MotionValue<number>,
) => {
  releaseDock(content, state);
  state.column = placed.column;
  capColumn(content, placed.column, placed.full);
  fade.jump(1);
  settle(x, content, placed.rest);
};
