import { useLocation } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { usePrefersReducedMotion } from "@/lib/dither";
import { cn } from "@/lib/utils";

const SEARCH_MATCH_HIGHLIGHT_MS = 1600;

export function AnchoredGroup({
  anchor,
  className,
  children,
}: {
  readonly anchor: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const hash = useLocation({ select: (location) => location.hash });
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const node = ref.current;
    if (node === null || hash !== anchor) return;

    node.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    node.dataset.searchMatch = "";
    const timer = window.setTimeout(() => {
      delete node.dataset.searchMatch;
    }, SEARCH_MATCH_HIGHLIGHT_MS);

    return () => {
      window.clearTimeout(timer);
      delete node.dataset.searchMatch;
    };
  }, [anchor, hash, reducedMotion]);

  return (
    <section
      ref={ref}
      id={anchor}
      className={cn(
        "scroll-mt-6 rounded-card outline-2 outline-offset-[6px] outline-transparent transition-[outline-color] duration-500 ease-out motion-reduce:transition-none data-search-match:outline-primary/45",
        className,
      )}
    >
      {children}
    </section>
  );
}
