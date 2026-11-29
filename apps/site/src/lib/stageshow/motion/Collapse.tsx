import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

interface CollapseProps {
  readonly open: boolean;
  readonly reveal?: "clip" | "drop";
  readonly className?: string;
  readonly children: ReactNode;
}

export const Collapse = ({ open, reveal = "clip", className, children }: CollapseProps) => {
  const [moving, setMoving] = useState(false);
  const [tall, setTall] = useState(false);
  const inner = useRef<HTMLDivElement>(null);
  const first = useRef(true);

  useLayoutEffect(() => {
    const height = inner.current?.scrollHeight ?? 0;
    if (height) setTall(height > 44);
    if (first.current) {
      first.current = false;
      return;
    }
    setMoving(true);
    const timer = setTimeout(() => setMoving(false), 900);
    return () => clearTimeout(timer);
  }, [open]);

  return (
    <div
      className={`ss-collapse ${className ?? ""}`}
      data-open={open || undefined}
      data-reveal={reveal}
      data-moving={moving || undefined}
      data-tall={tall || undefined}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && event.propertyName === "grid-template-rows") {
          setMoving(false);
        }
      }}
    >
      <div ref={inner} className="ss-collapse-inner">
        {reveal === "drop" ? <div className="ss-collapse-glide">{children}</div> : children}
      </div>
    </div>
  );
};
