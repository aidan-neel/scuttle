import type { Thread } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import {
  type ReactNode,
  type RefObject,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { canvasFloor } from "@/components/thread/ComposerDock.tsx";
import { rememberCrewRailOpen, setCrewRailOpen, useCrewRailOpen } from "@/lib/crewRail.ts";
import { createBlockResizeFilter } from "@/lib/resizeFilter.ts";
import { cn } from "@/lib/utils.ts";
import type { PrRef } from "../entityLinks.ts";
import { PrRailContext } from "../prRail.ts";
import { ConversationHeader } from "./ConversationHeader.tsx";
import { RailFocusContext } from "./railFocus.ts";
import { RailScrim } from "./RailScrim.tsx";
import { PANEL, RailSlot } from "./RailSlot.tsx";
import { useReadingColumn } from "./useReadingColumn.ts";

const RAIL_FLOOR = "--rail-floor";

// Docked, the rail leaves the transcript its full 54rem column. Narrower, it floats, sized by fitBesideRail.
// Beside the reading column it runs the full height; over the conversation it ends above the
// composer dock so Send/Stop and the composer controls stay in reach.
const RAIL_BOTTOM =
  "[--rail-bottom:max(0px,calc(var(--rail-clearance,var(--composer-dock-clearance,0px))-var(--rail-floor,0px)))]";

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
  const crewOpen = useCrewRailOpen();
  const [pr, select] = useState<PrRef | null>(null);
  const open = crewOpen || pr !== null;
  const prOpener = useRef<HTMLElement | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const conversation = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const home = useRef<HTMLButtonElement | null>(null);
  const { x, fade, shown, over } = useReadingColumn(area, conversation, open);
  useRailFloor(area, open);

  useLayoutEffect(() => {
    rememberCrewRailOpen(crewOpen && !over);
  }, [crewOpen, over]);

  const dismissOverlay = useEffectEvent(() => {
    select(null);
    if (over) setCrewRailOpen(false);
  });

  useLayoutEffect(() => () => dismissOverlay(), [thread.id]);

  return (
    <PrRailContext
      value={{
        pr,
        select: (next, link) => {
          if (link) prOpener.current = link;
          select(next);
        },
      }}
    >
      <RailFocusContext value={{ opener: pr ? prOpener : opener, home }}>
        <div
          ref={area}
          data-crew-rail-area=""
          className={cn(
            "@container/panels relative flex min-h-0 flex-1 overflow-clip",
            RAIL_BOTTOM,
          )}
        >
          {/* The panel clips the conversation inside it, which glides to wherever the rail leaves room. */}
          <div
            className={cn(PANEL, "relative flex min-h-0 min-w-0 flex-1 overflow-clip bg-canvas")}
          >
            {/* Reduced motion's global transition rule would land a rewrap's width and shift a frame late. */}
            <motion.section
              ref={conversation}
              style={{ x, opacity: fade }}
              className="relative flex min-h-0 min-w-0 flex-1 flex-col transition-none [&_.max-w-composer]:transition-none"
            >
              <ConversationHeader
                conversationX={x}
                toggleRef={home}
                titleSlot={titleSlot}
                menu={headerMenu}
              />
              {children}
              {/* Inside the section, so the composer's palette (z-40) stays above the scrim. */}
              <AnimatePresence initial={false}>
                {open && over && <RailScrim key="crew-rail-scrim" />}
              </AnimatePresence>
            </motion.section>
          </div>
          <AnimatePresence initial={false}>
            {open && (
              <RailSlot
                key="crew-rail"
                pr={pr}
                thread={thread}
                conversation={conversation}
                shown={shown}
              />
            )}
          </AnimatePresence>
        </div>
      </RailFocusContext>
    </PrRailContext>
  );
}
