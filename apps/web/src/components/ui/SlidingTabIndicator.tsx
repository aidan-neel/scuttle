import { motion, useReducedMotion } from "motion/react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";

export const ACTIVE_SELECTOR =
  "[data-active]:not([data-active='false']), [aria-selected='true'], [aria-pressed='true'], [aria-checked='true'], [aria-current='page']";

const OBSERVED_ATTRIBUTES = [
  "data-active",
  "aria-selected",
  "aria-pressed",
  "aria-checked",
  "aria-current",
];

type Axis = "x" | "y";

export interface SlideNode {
  readonly offsetLeft: number;
  readonly offsetTop: number;
  readonly offsetWidth: number;
  readonly offsetHeight: number;
  readonly offsetParent: unknown;
}

export interface SlideBox {
  readonly offset: number;
  readonly size: number;
  readonly crossOffset: number;
  readonly crossSize: number;
}

const isSlideNode = (value: unknown): value is SlideNode =>
  typeof value === "object" &&
  value !== null &&
  "offsetLeft" in value &&
  typeof value.offsetLeft === "number";

const offsetsWithin = (node: SlideNode, container: unknown): { x: number; y: number } | null => {
  let x = 0;
  let y = 0;
  let current: SlideNode | null = node;
  while (current !== null && current !== container) {
    x += current.offsetLeft;
    y += current.offsetTop;
    const parent: unknown = current.offsetParent;
    current = isSlideNode(parent) ? parent : null;
  }
  return current === container ? { x, y } : null;
};

export const measureSlide = (
  container: SlideNode,
  active: SlideNode,
  axis: Axis,
  inset: number,
): SlideBox | null => {
  const origin = offsetsWithin(active, container);
  if (origin === null) return null;
  const along = axis === "x";
  return {
    offset: (along ? origin.x : origin.y) + inset,
    size: Math.max(0, (along ? active.offsetWidth : active.offsetHeight) - inset * 2),
    crossOffset: along ? origin.y : origin.x,
    crossSize: along ? active.offsetHeight : active.offsetWidth,
  };
};

export const sameSlideBox = (a: SlideBox | null, b: SlideBox | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.offset === b.offset &&
    a.size === b.size &&
    a.crossOffset === b.crossOffset &&
    a.crossSize === b.crossSize);

interface SlideState {
  readonly box: SlideBox;
  readonly jump: boolean;
}

interface SlidingIndicatorProps {
  readonly activeKey: string | number | null | undefined;
  readonly containerRef?: RefObject<HTMLElement | null> | undefined;
  readonly selector?: string | undefined;
  readonly matchCross?: boolean | undefined;
  readonly instant?: boolean | undefined;
  readonly className?: string | undefined;
}

function SlidingIndicator({
  axis,
  inset,
  activeKey,
  containerRef,
  selector = ACTIVE_SELECTOR,
  matchCross = true,
  instant = false,
  className,
}: SlidingIndicatorProps & { readonly axis: Axis; readonly inset: number }) {
  const selfRef = useRef<HTMLSpanElement>(null);
  const [slide, setSlide] = useState<SlideState | null>(null);
  const reducedMotion = useReducedMotion() === true;

  useLayoutEffect(() => {
    const self = selfRef.current;
    const container = containerRef?.current ?? self?.parentElement ?? null;
    if (container === null) return;
    const observed = new Set<Element>();
    const measure = () => {
      const active = container.querySelector<HTMLElement>(selector);
      const box = active === null ? null : measureSlide(container, active, axis, inset);
      setSlide((prev) => {
        if (box === null) return null;
        if (prev !== null && sameSlideBox(prev.box, box)) return prev;
        return { box, jump: prev === null };
      });
      const targets = active === null ? [...container.children] : [...container.children, active];
      for (const target of targets) {
        if (target === self || observed.has(target)) continue;
        observed.add(target);
        resize.observe(target);
      }
    };
    const resize = new ResizeObserver(measure);
    const mutation = new MutationObserver(measure);
    resize.observe(container);
    mutation.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: OBSERVED_ATTRIBUTES,
    });
    measure();
    return () => {
      resize.disconnect();
      mutation.disconnect();
    };
  }, [axis, inset, activeKey, containerRef, selector]);

  const box = slide?.box ?? null;
  const still = instant || reducedMotion || isSoftwareRenderer() || slide === null || slide.jump;
  const along = axis === "x" ? { x: box?.offset ?? 0, width: box?.size ?? 0 } : undefined;
  const down = axis === "y" ? { y: box?.offset ?? 0, height: box?.size ?? 0 } : undefined;
  const cross =
    !matchCross || box === null
      ? undefined
      : axis === "x"
        ? { top: box.crossOffset, height: box.crossSize }
        : { left: box.crossOffset, width: box.crossSize };

  return (
    <motion.span
      ref={selfRef}
      aria-hidden
      initial={false}
      animate={{ ...along, ...down, opacity: box === null ? 0 : 1 }}
      transition={still ? { duration: 0 } : spring.snappy}
      style={{ ...(axis === "x" ? { left: 0 } : { top: 0 }), ...cross }}
      className={cn("pointer-events-none absolute", className)}
    />
  );
}

export function HorizontalSlidingIndicator({
  insetX = 0,
  ...props
}: SlidingIndicatorProps & { readonly insetX?: number | undefined }) {
  return <SlidingIndicator axis="x" inset={insetX} {...props} />;
}

export function VerticalSlidingIndicator({
  insetY = 0,
  ...props
}: SlidingIndicatorProps & { readonly insetY?: number | undefined }) {
  return <SlidingIndicator axis="y" inset={insetY} {...props} />;
}
