import { motion, useIsPresent, usePresenceData } from "motion/react";
import { type ReactNode, use, useEffectEvent, useLayoutEffect, useRef } from "react";
import { crossfade, fadeAway, reducedHeightReveal, useHeightReveal } from "@/lib/motion.ts";
import { HoldEndContext, useReportHeightStep } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils.ts";

const BOXES = { div: motion.div, li: motion.li } as const;

/**
 * `AnimatePresence`'s `custom` while a leaving box hands its place to a copy that lands just above
 * it in the same commit: the box leaves layout at once, holds no room and fades over the copy, so
 * nothing moves.
 */
export const HANDED_OVER = "handed-over";

const HANDOVER_EXIT = { opacity: 0, transition: fadeAway } as const;

/**
 * How a box first shows: revealing its height, or, where a leaving copy fades over it, landing at
 * full height and fading in.
 */
export type Arrival = "reveal" | "in-place";

const IN_PLACE = { initial: { height: "auto", opacity: 0 }, transition: crossfade } as const;

/** Lifts a box out of layout where it sits now and over the copy that took the room above it. */
const liftOverCopy = (element: HTMLElement) => {
  const { offsetTop, offsetLeft, offsetHeight, offsetWidth } = element;
  Object.assign(element.style, {
    position: "absolute",
    top: `${offsetTop - offsetHeight}px`,
    left: `${offsetLeft}px`,
    width: `${offsetWidth}px`,
  });
};

/**
 * A box that `AnimatePresence` adds and removes, revealing its height as it comes and goes. It
 * reads its own presence, so it knows when it leaves: its controls go inert at once, a view that
 * follows the end holds its place, and under reduced motion its content fades where it sits until
 * it is removed. Each height step it paints is reported, so that view carries it in the same frame.
 */
export function HeightReveal({
  as = "div",
  id,
  className,
  layout = false,
  fadeOnly = false,
  arrives = "reveal",
  onLeave,
  children,
}: {
  readonly as?: keyof typeof BOXES;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  readonly fadeOnly?: boolean;
  readonly layout?: "position" | false;
  readonly arrives?: Arrival;
  /** Runs as the box starts to leave, before its controls go inert, to move focus out of it. */
  readonly onLeave?: (box: HTMLElement) => void;
  readonly children: ReactNode;
}) {
  const present = useIsPresent();
  const presenceData: unknown = usePresenceData();
  const handedOver = !present && presenceData === HANDED_OVER;
  const motionReveal = useHeightReveal();
  const reveal = fadeOnly ? reducedHeightReveal : motionReveal;
  const reportStep = useReportHeightStep();
  const holdEnd = use(HoldEndContext);
  const box = useRef<HTMLElement | null>(null);
  const Box = BOXES[as];

  const leave = useEffectEvent((element: HTMLElement) => onLeave?.(element));

  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    if (present) {
      element.inert = false;
      return;
    }
    if (handedOver) liftOverCopy(element);
    const release = handedOver ? undefined : holdEnd();
    leave(element);
    element.inert = true;
    return release;
  }, [present, handedOver, holdEnd]);

  return (
    <Box
      ref={(element: HTMLElement | null) => {
        box.current = element;
      }}
      id={id}
      data-leaving={present ? undefined : ""}
      layout={layout}
      {...reveal}
      {...(arrives === "in-place" ? IN_PLACE : {})}
      exit={handedOver ? HANDOVER_EXIT : reveal.exit}
      onUpdate={reportStep}
      className={cn("overflow-y-clip", className)}
    >
      {children}
    </Box>
  );
}
