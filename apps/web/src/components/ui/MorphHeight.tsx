import { type ReactNode, useLayoutEffect, useRef } from "react";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";

const MORPH_MS = 220;
const MORPH_EASE = "cubic-bezier(0.23, 1, 0.32, 1)";
const MORPH_HEIGHT_TRANSITION = `height ${MORPH_MS}ms ${MORPH_EASE}`;

const morphAllowed = () =>
  !isSoftwareRenderer() && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const SETTLE_FRAMES: Keyframe[] = [
  { opacity: 0, transform: "translateY(2px)" },
  { opacity: 1, transform: "none" },
];

export const settleMorphedContent = (node: HTMLElement | null) => {
  if (node === null || !morphAllowed()) return;
  node.animate(SETTLE_FRAMES, { duration: MORPH_MS, easing: MORPH_EASE });
};

export const shouldMorphHeight = (from: number | null, next: number): from is number =>
  from !== null && Math.abs(next - from) > 0.5;

export function MorphHeight({
  children,
  className,
  innerClassName,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly innerClassName?: string | undefined;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (outer === null || inner === null) return;
    let previous: number | null = null;
    const clear = () => {
      outer.style.height = "";
      outer.style.transition = "";
      outer.style.overflow = "";
    };
    const settle = (event: TransitionEvent) => {
      if (event.target === outer && event.propertyName === "height") clear();
    };
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) return;
      const next = entry.borderBoxSize[0]?.blockSize ?? inner.offsetHeight;
      const morphing = outer.style.height !== "";
      const from = morphing ? outer.getBoundingClientRect().height : previous;
      previous = next;
      if (!shouldMorphHeight(from, next) || !morphAllowed()) {
        if (morphing) clear();
        return;
      }
      if (!morphing) {
        outer.style.transition = "none";
        outer.style.overflow = "hidden";
        outer.style.height = `${from}px`;
        outer.getBoundingClientRect();
      }
      outer.style.transition = MORPH_HEIGHT_TRANSITION;
      outer.style.height = `${next}px`;
    });
    outer.addEventListener("transitionend", settle);
    observer.observe(inner);
    return () => {
      observer.disconnect();
      outer.removeEventListener("transitionend", settle);
      clear();
    };
  }, []);

  return (
    <div ref={outerRef} className={className}>
      <div ref={innerRef} className={cn("flow-root", innerClassName)}>
        {children}
      </div>
    </div>
  );
}
