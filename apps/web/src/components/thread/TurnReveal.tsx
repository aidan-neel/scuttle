import { createRef, type ReactNode, use, useRef, useState } from "react";
import { FollowTravelContext, useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils.ts";
import type { ScrollHold } from "./useStickToBottom.ts";

const AT_REST = createRef<HTMLDivElement>();
/** The list's `gap-8`, which a landing turn carries inside its box so the gap opens with it. */
const TURN_GAP_PX = 32;

type TurnLead = "none" | "joins" | "follows";

/**
 * A turn that lands opens from zero height and follows its content until it first comes to rest,
 * so whatever renders after the list rides down with it instead of jumping past it. While it
 * opens it is the only height engine: its reply leaves growth to it, then takes over once it rests.
 * A turn after another carries the gap above it as padding: one that joins a group pulls itself
 * up over the gap, and the first turn of a group that follows leaves that pull to its group.
 * A box that holds only a silent turn is hidden, so its gap goes too.
 */
export function TurnReveal({
  entering,
  lead,
  reduced,
  children,
}: {
  readonly entering: boolean;
  readonly lead: TurnLead;
  readonly reduced: boolean;
  readonly children: (opening: boolean) => ReactNode;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const [opening, setOpening] = useState(entering);
  const [padded] = useState(entering && lead !== "none" && !reduced);
  const travelLeft = use(FollowTravelContext);
  useMeasuredHeight(opening ? box : AT_REST, {
    content,
    fromZero: entering,
    onRest: () => setOpening(false),
    lag: opening ? travelLeft : undefined,
  });

  return (
    <div
      ref={box}
      className={cn(
        "not-has-[>div>:not([data-turn-silent])]:hidden",
        padded && lead === "joins" && "-mt-8",
      )}
    >
      <div ref={content} className={cn("flow-root", padded && "pt-8")}>
        {children(opening)}
      </div>
    </div>
  );
}

/**
 * A group that lands after another pulls up over the list's gap, which its first turn opens. A
 * group can't lay out shorter than zero, so the pull sits here instead of on that turn's box.
 */
export function TurnGroup({
  pulls,
  reduced,
  scrollHold,
  anchored,
  overflowReserve,
  children,
}: {
  readonly pulls: boolean;
  readonly reduced: boolean;
  /** Its reserve refs size the anchored turn's reserve to the view as the view resizes. */
  readonly scrollHold: ScrollHold;
  readonly anchored: boolean;
  readonly overflowReserve: boolean;
  readonly children: ReactNode;
}) {
  const [pulled] = useState(pulls && !reduced);

  // `transition-none`: reduced motion's global transition rule would land a new reserve a frame
  // after the scroll that relies on it.
  return (
    <div
      ref={
        anchored && !overflowReserve
          ? scrollHold.anchorReserve(pulled ? TURN_GAP_PX : 0)
          : undefined
      }
      data-turn-group=""
      className={cn(
        "flex flex-col gap-8 transition-none",
        pulled && "-mt-8",
        overflowReserve && "relative",
      )}
    >
      {children}
      {overflowReserve && (
        // An absolute box still extends the scroll range. pb-10 matches the scroller's own
        // bottom padding, which only in-flow content gets.
        <div
          ref={scrollHold.overflowReserve}
          aria-hidden
          data-anchor-reserve=""
          className={cn(
            "pointer-events-none invisible absolute inset-x-0 box-content pb-10 transition-none",
            pulled ? "top-8" : "top-0",
          )}
        />
      )}
    </div>
  );
}
