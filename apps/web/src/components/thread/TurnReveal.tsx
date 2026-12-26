import { createRef, type ReactNode, use, useRef, useState } from "react";
import { FollowTravelContext, useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils.ts";

const AT_REST = createRef<HTMLDivElement>();

/**
 * A turn that lands opens from zero height and follows its content until it first comes to rest,
 * so whatever renders after the list rides down with it instead of jumping past it. While it
 * opens it is the only height engine: its reply leaves growth to it, then takes over once it rests.
 * A turn after another pulls itself up over the list's `gap-8` and carries it as padding instead,
 * so the gap opens with it.
 */
export function TurnReveal({
  entering,
  follows,
  reduced,
  children,
}: {
  readonly entering: boolean;
  readonly follows: boolean;
  readonly reduced: boolean;
  readonly children: (opening: boolean) => ReactNode;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const [opening, setOpening] = useState(entering);
  const [padded] = useState(entering && follows && !reduced);
  const travelLeft = use(FollowTravelContext);
  useMeasuredHeight(opening ? box : AT_REST, {
    content,
    fromZero: entering,
    onRest: () => setOpening(false),
    lag: opening ? travelLeft : undefined,
  });

  return (
    <div ref={box} className={cn(padded && "-mt-8")}>
      <div ref={content} className={cn("flow-root", padded && "pt-8")}>
        {children(opening)}
      </div>
    </div>
  );
}
