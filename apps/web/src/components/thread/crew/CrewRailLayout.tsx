import type { Thread } from "@scuttle/contracts";
import {
  AnimatePresence,
  animate,
  type MotionValue,
  motion,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { canvasFloor } from "@/components/thread/ComposerDock.tsx";
import { rememberCrewRailOpen, setCrewRailOpen, useCrewRailOpen } from "@/lib/crewRail.ts";
import { crossfade, spring } from "@/lib/motion.ts";
import { createBlockResizeFilter } from "@/lib/resizeFilter.ts";
import { cn } from "@/lib/utils.ts";
import { CrewRail } from "./CrewRail.tsx";
import {
  type ColumnState,
  capColumn,
  glideColumn,
  releaseDock,
  rewrapAtOnce,
} from "./columnRewrap.ts";
import { fitBesideRail } from "./railFit.ts";
import { RailFocusContext, railEscapeListener, useCloseCrewRail } from "./railFocus.ts";
import { RailScrim } from "./RailScrim.tsx";
import { RailToggle } from "./RailToggle.tsx";
import { useCoveredInert } from "./useCoveredInert.ts";

const RAIL_FLOOR = "--rail-floor";
const RAIL_WIDTH = "--rail-fit";
const RAIL_CLEARANCE = "--rail-clearance";
const COLUMN_WIDTH = "--container-composer";
const SLOT = "[data-crew-rail-slot]";

// Docked, the rail leaves the transcript its full 54rem column. Narrower, it floats, sized by fitBesideRail.
// Beside the reading column it runs the full height; over the conversation it ends above the
// composer dock so Send/Stop and the composer controls stay in reach.
const RAIL_BOTTOM =
  "[--rail-bottom:max(0px,calc(var(--rail-clearance,var(--composer-dock-clearance,0px))-var(--rail-floor,0px)))]";
const RAIL_OVERLAY =
  "@max-[81.25rem]/panels:absolute @max-[81.25rem]/panels:top-0 @max-[81.25rem]/panels:right-0 @max-[81.25rem]/panels:z-20 @max-[81.25rem]/panels:bottom-(--rail-bottom)";
const PANEL = "md:rounded-canvas md:border md:border-canvas-edge";
const RAIL_PANEL = cn(
  PANEL,
  "max-w-none rounded-canvas bg-canvas @max-[81.25rem]/panels:w-[var(--rail-fit,22rem)] @max-[81.25rem]/panels:shadow-(--shadow-menu)",
);

// Docked, the open rail holds the window's top-right corner. Floating, the header ends at the
// rail. Otherwise the header holds the corner and clears the window controls itself.
const HEADER_INSET = {
  title: {
    alone: "md:pr-[calc(1rem+var(--desktop-controls-inset))]",
    besideRail:
      "md:@max-[81.25rem]/panels:pr-[max(calc(1rem+var(--desktop-controls-inset)),calc(1.5rem+var(--rail-fit,0px)))]",
  },
  floating: {
    alone: "md:pr-[calc(0.75rem+var(--desktop-controls-inset))]",
    besideRail:
      "md:@max-[81.25rem]/panels:pr-[max(calc(0.75rem+var(--desktop-controls-inset)),calc(1.25rem+var(--rail-fit,0px)))]",
  },
} as const;
const HEADER_GLIDE =
  "@max-[81.25rem]/panels:transition-[padding] @max-[81.25rem]/panels:duration-320 @max-[81.25rem]/panels:ease-in-out";

/** Publishes how far the panels sit above the canvas floor, where the dock clearance is measured. */
function useRailFloor(area: RefObject<HTMLElement | null>, open: boolean) {
  useLayoutEffect(() => {
    if (!open) return;
    const box = area.current;
    const canvas = box?.closest<HTMLElement>("[data-workspace-canvas]");
    if (box == null || canvas == null) return;

    let published = "";
    const hasBlockResize = createBlockResizeFilter();
    const publish = (entries: ReadonlyArray<ResizeObserverEntry>) => {
      if (!hasBlockResize(entries)) return;
      const floor = `${Math.round(canvasFloor(canvas) - box.getBoundingClientRect().bottom)}px`;
      if (floor === published) return;
      published = floor;
      box.style.setProperty(RAIL_FLOOR, floor);
    };
    const observer = new ResizeObserver(publish);
    observer.observe(box);
    observer.observe(canvas);

    return () => observer.disconnect();
  }, [area, open]);
}

interface Placement {
  /** Where the conversation rests on x. */
  readonly rest: number;
  /** The reading column's width cap. */
  readonly column: number;
  /** The reading column's width with nothing beside it. */
  readonly full: number;
  /** The open rail floats over the conversation instead of beside it. */
  readonly over: boolean;
}

const placeColumn = (box: HTMLElement, content: HTMLElement, open: boolean): Placement => {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const column = Number.parseFloat(getComputedStyle(box).getPropertyValue(COLUMN_WIDTH)) * rem;
  if (!open) return { rest: 0, column, full: column, over: false };

  const slot = box.querySelector(SLOT);
  const floating = slot !== null && getComputedStyle(slot).position === "absolute";
  const fit = floating ? fitBesideRail(content.offsetWidth, column, rem) : null;
  const beside = fit?.kind === "beside" ? fit : null;
  const capped = beside !== null && beside.column < column ? beside.column : column;

  if (beside === null) {
    box.style.removeProperty(RAIL_WIDTH);
    box.style.removeProperty(RAIL_CLEARANCE);
    return { rest: 0, column: capped, full: column, over: fit?.kind === "over" };
  }
  box.style.setProperty(RAIL_WIDTH, `${beside.rail}px`);
  box.style.setProperty(RAIL_CLEARANCE, "0px");

  return { rest: -beside.shift, column: capped, full: column, over: false };
};

const settle = (x: MotionValue<number>, content: HTMLElement, offset: number) => {
  x.jump(offset);
  content.style.transform = `translateX(${offset}px)`;
};

/**
 * Keeps the reading column clear of the rail. Docked, the conversation resizes once and glides
 * to its new centre instead of jumping there. Floating, it glides left beside the rail so the
 * rail hides none of it; when the column must narrow too, glideColumn rewraps it mid-slide.
 * A resize holds the left edge for the first frame. Under reduced motion it lands in one commit
 * instead, with the transcript still at its end. Applied at commit, before any frame paints, and
 * again on resize.
 */
function useReadingColumn(
  area: RefObject<HTMLElement | null>,
  column: RefObject<HTMLElement | null>,
  open: boolean,
) {
  const x = useMotionValue(0);
  const fade = useMotionValue(1);
  const still = useReducedMotion() === true;
  const [over, setOver] = useState(false);
  const last = useRef<{ readonly open: boolean; width: number; rest: number } | null>(null);
  const drawn = useRef<ColumnState | null>(null);
  const stopGlide = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const box = area.current;
    const content = column.current;
    if (box === null || content === null) return;
    const observer = new ResizeObserver((entries) => {
      const state = last.current;
      const columnState = drawn.current;
      if (state === null || columnState === null) return;
      const contentEntry = entries.find((entry) => entry.target === content);
      const observedWidth =
        contentEntry?.borderBoxSize?.[0]?.inlineSize ?? contentEntry?.contentRect.width;
      const gliding = stopGlide.current !== null || columnState.dock !== null;
      if (!state.open && !gliding && state.rest === 0) {
        if (observedWidth !== undefined) state.width = observedWidth;
        return;
      }
      state.width = observedWidth ?? content.offsetWidth;
      const placed = placeColumn(box, content, state.open);
      setOver(placed.over);
      if (!gliding && placed.column === columnState.column && placed.rest === state.rest) return;
      stopGlide.current?.();
      stopGlide.current = null;
      releaseDock(content, columnState);
      columnState.column = placed.column;
      capColumn(content, placed.column, placed.full);
      fade.jump(1);
      state.rest = placed.rest;
      settle(x, content, placed.rest);
    });
    observer.observe(content);
    observer.observe(box);

    return () => {
      observer.disconnect();
      stopGlide.current?.();
    };
  }, [area, column, fade, x]);

  useLayoutEffect(() => {
    const box = area.current;
    const content = column.current;
    if (box === null || content === null) return;
    const before = last.current;
    if (!open && before === null) {
      last.current = { open: false, width: still ? 0 : content.offsetWidth, rest: 0 };
      return;
    }
    const width = content.offsetWidth;
    const placed = placeColumn(box, content, open);
    setOver(placed.over);
    const { rest } = placed;
    last.current = { open, width, rest };
    stopGlide.current?.();
    stopGlide.current = null;
    const state = drawn.current ?? { column: placed.full, dock: null };
    drawn.current = state;
    if (still || before === null || before.open === open) {
      const land = () => {
        releaseDock(content, state);
        state.column = placed.column;
        capColumn(content, placed.column, placed.full);
        fade.jump(1);
        settle(x, content, rest);
      };
      if (still) rewrapAtOnce(content, land);
      else land();
      return;
    }

    const from = x.get() + (before.width - width) / 2;
    settle(x, content, from);
    if (placed.column !== state.column || state.dock !== null) {
      stopGlide.current = glideColumn(content, x, fade, state, from, placed);
      return;
    }
    if (fade.get() < 1) animate(fade, 1, crossfade);
    if (Math.abs(from - rest) >= 1) animate(x, rest, spring.rail);
    else settle(x, content, rest);
  }, [area, column, fade, open, still, x]);

  return { x, fade, over };
}

function useEscapeCloses(close: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = railEscapeListener(close);
    document.addEventListener("keydown", onKeyDown);

    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, enabled]);
}

function RailSlot({
  thread,
  conversation,
}: {
  readonly thread: Thread;
  readonly conversation: RefObject<HTMLElement | null>;
}) {
  const present = useIsPresent();
  const slot = useRef<HTMLDivElement>(null);
  const close = useCloseCrewRail();
  const still = useReducedMotion() === true;
  useCoveredInert(slot, conversation, present);
  useEscapeCloses(close, present);
  const away = still ? { opacity: 0 } : { x: "100%", opacity: 0 };

  return (
    <motion.div
      ref={slot}
      data-crew-rail-slot=""
      inert={!present}
      initial={away}
      animate={{ x: 0, opacity: 1 }}
      exit={away}
      transition={still ? crossfade : spring.rail}
      className={cn(
        "flex min-h-0 max-w-full shrink-0 justify-end pl-2 @max-[81.25rem]/panels:py-2 @max-[81.25rem]/panels:pr-2",
        !present && "absolute top-0 right-0 bottom-0",
        RAIL_OVERLAY,
      )}
    >
      <CrewRail thread={thread} className={RAIL_PANEL} />
    </motion.div>
  );
}

export function CrewRailLayout({
  thread,
  headerMenu,
  titleSlot,
  children,
}: {
  readonly thread: Thread;
  readonly headerMenu: ReactNode;
  readonly titleSlot?: ReactNode;
  readonly children: ReactNode;
}) {
  const open = useCrewRailOpen();
  const area = useRef<HTMLDivElement>(null);
  const conversation = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const home = useRef<HTMLButtonElement | null>(null);
  const railPlacement = open ? "besideRail" : "alone";
  const { x, fade, over } = useReadingColumn(area, conversation, open);
  // The conversation slides left to clear a floating rail. Its header stays where it was.
  const headerX = useTransform(x, (offset) => Math.max(0, -offset));
  useRailFloor(area, open);

  useLayoutEffect(() => {
    rememberCrewRailOpen(open && !over);
  }, [open, over]);

  const dismissOverlay = useEffectEvent(() => {
    if (over) setCrewRailOpen(false);
  });

  useLayoutEffect(() => () => dismissOverlay(), [thread.id]);

  return (
    <RailFocusContext value={{ opener, home }}>
      <div
        ref={area}
        data-crew-rail-area=""
        className={cn("@container/panels relative flex min-h-0 flex-1 overflow-clip", RAIL_BOTTOM)}
      >
        {/* The panel stays put while the conversation inside it glides clear of a floating rail. */}
        <div className={cn(PANEL, "relative flex min-h-0 min-w-0 flex-1 overflow-clip bg-canvas")}>
          {/* Reduced motion's global transition rule would land a rewrap's width and shift a frame late. */}
          <motion.section
            ref={conversation}
            style={{ x, opacity: fade }}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col transition-none [&_.max-w-composer]:transition-none"
          >
            {titleSlot !== undefined ? (
              <motion.header
                data-crew-rail-header=""
                style={{ x: headerX }}
                className={cn(
                  HEADER_GLIDE,
                  "desktop-drag flex h-12 shrink-0 items-center gap-2.5 px-4",
                  HEADER_INSET.title[railPlacement],
                )}
              >
                <ExpandSidebarButton />
                <div className="flex min-w-0 flex-1 items-center gap-2.5">{titleSlot}</div>
                <div className="desktop-no-drag ml-auto flex shrink-0 items-center gap-1">
                  <RailToggle ref={home} />
                  {headerMenu}
                </div>
              </motion.header>
            ) : (
              <motion.header
                data-crew-rail-header=""
                style={{ x: headerX }}
                className={cn(
                  HEADER_GLIDE,
                  "pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-3 pt-2.5",
                  HEADER_INSET.floating[railPlacement],
                )}
              >
                <div className="pointer-events-auto">
                  <ExpandSidebarButton />
                </div>
                <div className="desktop-no-drag pointer-events-auto flex items-center gap-1">
                  <RailToggle ref={home} />
                  {headerMenu}
                </div>
              </motion.header>
            )}
            {children}
            {/* Inside the section, so the composer's palette (z-40) stays above the scrim. */}
            <AnimatePresence initial={false}>
              {open && over && <RailScrim key="crew-rail-scrim" />}
            </AnimatePresence>
          </motion.section>
        </div>
        <AnimatePresence initial={false}>
          {open && <RailSlot key="crew-rail" thread={thread} conversation={conversation} />}
        </AnimatePresence>
      </div>
    </RailFocusContext>
  );
}
