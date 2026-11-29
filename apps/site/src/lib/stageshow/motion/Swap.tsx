import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useMotion } from "@/lib/motion/MotionProvider";

interface SwapProps {
  readonly id: string;
  readonly children: ReactNode;
  readonly duration?: number;
  readonly className?: string;
}

interface Outgoing {
  readonly id: string;
  readonly node: ReactNode;
}

export const Swap = ({ id, children, duration = 360, className }: SwapProps) => {
  const { reducedMotion } = useMotion();
  const inner = useRef<HTMLSpanElement>(null);
  const last = useRef<ReactNode>(children);
  const [shownId, setShownId] = useState(id);
  const [prev, setPrev] = useState<Outgoing | null>(null);
  const [width, setWidth] = useState<number | null>(null);

  if (shownId !== id) {
    setPrev(reducedMotion ? null : { id: shownId, node: last.current });
    setShownId(id);
  }

  useLayoutEffect(() => {
    last.current = children;
  });

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    setWidth(Number.parseFloat(getComputedStyle(el).width) || 0);
  }, [id]);

  useEffect(() => {
    if (!prev) return;
    const timer = setTimeout(() => setPrev(null), duration);
    return () => clearTimeout(timer);
  }, [prev, duration]);

  return (
    <span
      className={`ss-swap ${className ?? ""}`}
      style={{
        transition: prev ? `width ${duration}ms cubic-bezier(0.25, 0.8, 0.25, 1)` : "none",
        width: width ?? undefined,
      }}
    >
      {prev ? (
        <span
          key={`p${prev.id}`}
          className="ss-swap-out"
          style={{ animationDuration: `${duration * 0.5}ms` }}
        >
          {prev.node}
        </span>
      ) : null}
      <span
        key={`c${id}`}
        ref={inner}
        className="ss-swap-in"
        style={{
          animationDuration: `${duration}ms`,
          animationName: reducedMotion ? "none" : undefined,
        }}
      >
        {children}
      </span>
    </span>
  );
};
