import type { Thread } from "@scuttle/contracts";
import { type MotionValue, motion, usePresence, useTransform } from "motion/react";
import { type RefObject, useEffect, useRef } from "react";
import { cn } from "@/lib/utils.ts";
import { PrRail } from "../EntityHoverCards.tsx";
import type { PrRef } from "../entityLinks.ts";
import { CrewRail } from "./CrewRail.tsx";
import { railEscapeListener, useCloseCrewRail } from "./railFocus.ts";
import { useCoveredInert } from "./useCoveredInert.ts";

const OPAQUE_AT = 0.4;

export const PANEL = "md:rounded-canvas md:border md:border-canvas-edge";
const RAIL_PANEL = cn(
  PANEL,
  "max-w-none rounded-canvas bg-canvas @max-[81.25rem]/panels:w-[var(--rail-fit,22rem)] @max-[81.25rem]/panels:shadow-(--shadow-menu)",
);
const RAIL_OVERLAY =
  "@max-[81.25rem]/panels:absolute @max-[81.25rem]/panels:top-0 @max-[81.25rem]/panels:right-0 @max-[81.25rem]/panels:z-20 @max-[81.25rem]/panels:bottom-(--rail-bottom)";

const railX = (shown: number) => `${(1 - shown) * 100}%`;
const railOpacity = (shown: number) => Math.min(1, shown / OPAQUE_AT);

function useEscapeCloses(close: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = railEscapeListener(close);
    document.addEventListener("keydown", onKeyDown);

    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, enabled]);
}

/** Keeps the closing rail mounted until its slide has carried it out. */
function useLeaveWhenHidden(shown: MotionValue<number>) {
  const [present, safeToRemove] = usePresence();

  useEffect(() => {
    if (present) return;
    if (shown.get() === 0) {
      let cancelled = false;
      // Defer past PresenceChild's own commit effect, which runs after its children's effects.
      queueMicrotask(() => {
        if (!cancelled) safeToRemove();
      });
      return () => {
        cancelled = true;
      };
    }
    return shown.on("change", (value) => {
      if (value === 0) safeToRemove();
    });
  }, [present, safeToRemove, shown]);

  return present;
}

export function RailSlot({
  thread,
  pr,
  conversation,
  shown,
}: {
  readonly thread: Thread;
  readonly pr: PrRef | null;
  readonly conversation: RefObject<HTMLElement | null>;
  readonly shown: MotionValue<number>;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const close = useCloseCrewRail();
  const present = useLeaveWhenHidden(shown);
  const x = useTransform(shown, railX);
  const opacity = useTransform(shown, railOpacity);
  useCoveredInert(slot, conversation, present);
  useEscapeCloses(close, present);

  return (
    <motion.div
      ref={slot}
      data-crew-rail-slot=""
      inert={!present}
      style={{ x, opacity }}
      className={cn(
        "flex min-h-0 max-w-full shrink-0 justify-end pl-2 @max-[81.25rem]/panels:py-2 @max-[81.25rem]/panels:pr-2",
        !present && "absolute top-0 right-0 bottom-0",
        RAIL_OVERLAY,
      )}
    >
      {pr ? (
        <PrRail key={pr.canonicalUrl} pr={pr} className={RAIL_PANEL} />
      ) : (
        <CrewRail thread={thread} className={RAIL_PANEL} />
      )}
    </motion.div>
  );
}
