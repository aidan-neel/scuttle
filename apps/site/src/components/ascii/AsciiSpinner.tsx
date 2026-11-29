import { useRef } from "react";

import { spinnerFrame, STILL_SPINNER } from "@/lib/ascii/glyphs";
import { useClock, useMotion } from "@/lib/motion/MotionProvider";

interface AsciiSpinnerProps {
  readonly className?: string;
  readonly offset?: number;
}

export const AsciiSpinner = ({ className, offset = 0 }: AsciiSpinnerProps) => {
  const ref = useRef<HTMLSpanElement>(null);
  const { clock } = useMotion();

  useClock((time) => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const glyph = spinnerFrame(time + offset, clock.isStill());
    if (el.textContent !== glyph) {
      el.textContent = glyph;
    }
  });

  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={`glyphs inline-block text-center select-none ${className ?? ""}`}
    >
      {STILL_SPINNER}
    </span>
  );
};
