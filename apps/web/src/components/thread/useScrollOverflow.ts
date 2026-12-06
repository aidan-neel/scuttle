import { type RefObject, useEffect, useState } from "react";

const isScrollOverflowing = (element: HTMLElement) => element.scrollWidth > element.clientWidth;

export function useScrollOverflow(ref: RefObject<HTMLElement | null>, content: string): boolean {
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (element === null) return;

    const measure = () => setOverflowing(isScrollOverflowing(element));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);

    return () => observer.disconnect();
  }, [ref, content]);

  return overflowing;
}
