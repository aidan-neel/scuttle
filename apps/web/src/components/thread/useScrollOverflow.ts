import { type RefObject, useEffect, useRef, useState } from "react";

const isScrollOverflowing = (element: HTMLElement) => element.scrollWidth > element.clientWidth;

const measures = new Map<Element, () => void>();
const dirty = new Set<Element>();
let sharedObserver: ResizeObserver | null = null;
let frame: number | null = null;

/** Reads every box that changed since the last frame, so a screen of code forces one layout. */
const measureDirty = () => {
  frame = null;
  const elements = [...dirty];
  dirty.clear();
  for (const element of elements) {
    if (!element.isConnected) continue;
    measures.get(element)?.();
  }
};

const scheduleMeasure = (elements: Iterable<Element>) => {
  for (const element of elements) {
    if (measures.has(element)) dirty.add(element);
  }
  frame ??= requestAnimationFrame(measureDirty);
};

// A test double may report that layout settled without naming the boxes that changed.
const onResize: ResizeObserverCallback = (entries = []) => {
  scheduleMeasure(entries.length > 0 ? entries.map((entry) => entry.target) : measures.keys());
};

const watch = (element: HTMLElement, measure: () => void) => {
  if (typeof ResizeObserver !== "function") return () => undefined;
  sharedObserver ??= new ResizeObserver(onResize);
  measures.set(element, measure);
  sharedObserver.observe(element, { box: "border-box" });

  return () => {
    measures.delete(element);
    dirty.delete(element);
    if (measures.size > 0) return;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    sharedObserver?.disconnect();
    sharedObserver = null;
  };
};

/**
 * Whether the element scrolls sideways. It only reads widths once the resize observer reports a
 * laid-out box, so a block inside a `content-visibility: auto` turn stays unlaid until it shows.
 * The border box grows with a classic horizontal scrollbar, which reports overflow while `live`
 * content streams in; a change to settled content measures again once the box has laid out.
 * One observer and one frame serve every block, so a thread switch reads each box once.
 */
export function useScrollOverflow(
  ref: RefObject<HTMLElement | null>,
  content: string,
  live: boolean,
): boolean {
  const [overflowing, setOverflowing] = useState(false);
  const laidOutRef = useRef(false);

  useEffect(() => {
    const element = ref.current;
    if (element === null) return;

    const measure = () => {
      laidOutRef.current = true;
      setOverflowing(isScrollOverflowing(element));
    };

    return watch(element, measure);
  }, [ref]);

  useEffect(() => {
    const element = ref.current;
    if (live || element === null || !laidOutRef.current) return;

    setOverflowing(isScrollOverflowing(element));
  }, [ref, content, live]);

  return overflowing;
}
