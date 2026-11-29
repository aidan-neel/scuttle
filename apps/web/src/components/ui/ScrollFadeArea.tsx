import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const FADE_PX = 32;

export interface ScrollEdges {
  readonly up: boolean;
  readonly down: boolean;
}

export const scrollEdges = (metrics: {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}): ScrollEdges => ({
  up: metrics.scrollTop > 1,
  down: metrics.scrollTop + metrics.clientHeight < metrics.scrollHeight - 1,
});

export const scrollFadeMask = ({ up, down }: ScrollEdges): string | undefined => {
  if (!up && !down) return undefined;
  const top = up ? `transparent 0, #000 ${FADE_PX}px` : "#000 0";
  const bottom = down ? `#000 calc(100% - ${FADE_PX}px), transparent 100%` : "#000 100%";
  return `linear-gradient(to bottom, ${top}, ${bottom})`;
};

export function ScrollFadeArea({
  children,
  maxHeightClassName = "max-h-[22rem]",
  className,
}: {
  readonly children: ReactNode;
  readonly maxHeightClassName?: string;
  readonly className?: string;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<ScrollEdges>({ up: false, down: false });

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (viewport === null || content === null) return;
    const measure = () => {
      const next = scrollEdges(viewport);
      setEdges((prev) => (prev.up === next.up && prev.down === next.down ? prev : next));
    };
    measure();
    viewport.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(content);
    return () => {
      viewport.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, []);

  const mask = scrollFadeMask(edges);
  return (
    <div
      ref={viewportRef}
      className={cn("overflow-y-auto overscroll-contain", maxHeightClassName)}
      style={mask === undefined ? undefined : { maskImage: mask, WebkitMaskImage: mask }}
    >
      <div ref={contentRef} className={className}>
        {children}
      </div>
    </div>
  );
}
