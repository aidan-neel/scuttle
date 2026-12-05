import type { Thread } from "@scuttle/contracts";
import {
  AnimatePresence,
  animate,
  motion,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { WorkspaceHeaderActions } from "@/components/shell/WorkspaceHeaderContext.tsx";
import { useCrewRailOpen } from "@/lib/crewRail.ts";
import { isEditableElement } from "@/lib/globalShortcuts.ts";
import { spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { RailToggle } from "./CrewDock.tsx";
import { CrewRail } from "./CrewRail.tsx";
import { RailFocusContext, useCloseCrewRail } from "./railFocus.ts";
import { useCoveredInert } from "./useCoveredInert.ts";

const RAIL_FLOOR = "--rail-floor";

// Docked, the rail must leave the transcript 57.5rem: botGutter's 54.5rem plus padding and
// scrollbar gutters. Narrower, it floats over the conversation, ending above the composer dock
// so Send/Stop and the composer controls stay in reach.
const RAIL_OVERLAY =
  "@max-[80rem]/panels:absolute @max-[80rem]/panels:top-0 @max-[80rem]/panels:right-0 @max-[80rem]/panels:z-20 @max-[80rem]/panels:bottom-[max(0px,calc(var(--composer-dock-clearance,0px)-var(--rail-floor,0px)))]";
const RAIL_CARD =
  "max-w-none rounded-composer border border-edge bg-panel @max-[80rem]/panels:shadow-(--shadow-menu)";
const OWNS_ESCAPE = '[role="dialog"], [role="menu"], [role="listbox"]';

/** Publishes how far the panels sit above the viewport floor, where the dock clearance is measured. */
function useRailFloor(area: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const box = area.current;
    if (box === null) return;

    const publish = () => {
      const floor = document.documentElement.clientHeight - box.getBoundingClientRect().bottom;
      box.style.setProperty(RAIL_FLOOR, `${Math.round(floor)}px`);
    };
    const observer = new ResizeObserver(publish);
    observer.observe(box);
    window.addEventListener("resize", publish);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", publish);
    };
  }, [area]);
}

/**
 * When the docked rail takes or gives back its space, the conversation resizes once and glides
 * to its new centre instead of jumping there. Applied at commit, before any frame paints.
 */
function useColumnGlide(column: RefObject<HTMLElement | null>, open: boolean) {
  const x = useMotionValue(0);
  const still = useReducedMotion() === true;
  const last = useRef<{ readonly open: boolean; width: number } | null>(null);

  useLayoutEffect(() => {
    const content = column.current;
    if (content === null) return;
    const observer = new ResizeObserver(() => {
      if (last.current !== null) last.current.width = content.offsetWidth;
    });
    observer.observe(content);

    return () => observer.disconnect();
  }, [column]);

  useLayoutEffect(() => {
    const content = column.current;
    if (content === null) return;
    const before = last.current;
    const width = content.offsetWidth;
    last.current = { open, width };
    if (still || before === null || before.open === open) return;
    const shift = (before.width - width) / 2;
    if (Math.abs(shift) < 1) return;

    x.jump(x.get() + shift);
    content.style.transform = `translateX(${x.get()}px)`;
    animate(x, 0, spring.sidebar);
  }, [column, open, still, x]);

  return x;
}

function useEscapeCloses(close: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      const inRail = target?.closest("[data-crew-rail]") != null;
      if (!inRail && (isEditableElement(target) || target?.closest(OWNS_ESCAPE) != null)) return;
      close();
    };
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
  useCoveredInert(slot, conversation, present);
  useEscapeCloses(close, present);

  return (
    <motion.div
      ref={slot}
      data-crew-rail-slot=""
      inert={!present}
      initial={{ x: "100%", opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: "100%", opacity: 0 }}
      transition={spring.sidebar}
      className={cn(
        "flex min-h-0 max-w-full shrink-0 justify-end py-2 pr-2",
        !present && "absolute top-0 right-0 bottom-0",
        RAIL_OVERLAY,
      )}
    >
      <CrewRail thread={thread} className={RAIL_CARD} />
    </motion.div>
  );
}

export function CrewRailLayout({
  thread,
  headerMenu,
  children,
}: {
  readonly thread: Thread;
  readonly headerMenu: ReactNode;
  readonly children: ReactNode;
}) {
  const open = useCrewRailOpen();
  const area = useRef<HTMLDivElement>(null);
  const conversation = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const home = useRef<HTMLButtonElement | null>(null);
  const x = useColumnGlide(conversation, open);
  useRailFloor(area);

  return (
    <RailFocusContext value={{ opener, home }}>
      <div ref={area} className="@container/panels relative flex min-h-0 flex-1 overflow-clip">
        <WorkspaceHeaderActions>
          <RailToggle ref={home} />
          {headerMenu}
        </WorkspaceHeaderActions>
        <motion.section
          ref={conversation}
          style={{ x }}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {children}
        </motion.section>
        <AnimatePresence initial={false}>
          {open && <RailSlot key="crew-rail" thread={thread} conversation={conversation} />}
        </AnimatePresence>
      </div>
    </RailFocusContext>
  );
}
