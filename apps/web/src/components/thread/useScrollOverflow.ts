import { type RefObject, useEffect, useRef, useState } from "react";

const isScrollOverflowing = (element: HTMLElement) => element.scrollWidth > element.clientWidth;

/**
 * Whether the element scrolls sideways. It only reads widths once the resize observer reports a
 * laid-out box, so a block inside a `content-visibility: auto` turn stays unlaid until it shows.
 * The border box grows with a classic horizontal scrollbar, which reports overflow while `live`
 * content streams in; a change to settled content measures again once the box has laid out.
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

    const observer = new ResizeObserver(() => {
      laidOutRef.current = true;
      setOverflowing(isScrollOverflowing(element));
    });
    observer.observe(element, { box: "border-box" });

    return () => observer.disconnect();
  }, [ref]);

  useEffect(() => {
    const element = ref.current;
    if (live || element === null || !laidOutRef.current) return;

    setOverflowing(isScrollOverflowing(element));
  }, [ref, content, live]);

  return overflowing;
}
