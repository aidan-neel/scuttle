import { motion, useReducedMotion } from "motion/react";
import type { Point } from "./designCanvasModel.ts";

const PRESENCE_COLOR = "#7c6bf6";

export function DesignPresenceCursor({
  point,
  label,
}: {
  readonly point: Point;
  readonly label: string;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      aria-live="polite"
      role="status"
      className="pointer-events-none absolute top-0 left-0 z-10"
      initial={{ x: point.x, y: point.y, opacity: 0, scale: 0.9 }}
      animate={{ x: point.x, y: point.y, opacity: 1, scale: 1 }}
      transition={
        reduceMotion
          ? { duration: 0 }
          : { type: "spring", stiffness: 260, damping: 30, mass: 0.8, opacity: { duration: 0.15 } }
      }
    >
      <svg
        aria-hidden
        width="18"
        height="18"
        viewBox="0 0 18 18"
        className="-translate-x-[3px] -translate-y-[3px] drop-shadow-[0_1px_2px_rgb(0_0_0/45%)]"
      >
        <path
          d="M3.2 2.4 15 7.3c.6.25.56 1.12-.06 1.3l-4.6 1.36a1 1 0 0 0-.67.65L8.3 15.1c-.19.6-1.04.63-1.28.04L2.1 3.5c-.26-.64.38-1.28 1.1-1.1Z"
          fill={PRESENCE_COLOR}
          stroke="white"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
      </svg>
      <span
        className="absolute top-3 left-3.5 rounded-full px-2.5 py-1 text-label whitespace-nowrap text-white shadow-[0_4px_14px_-4px_rgb(76_58_220/60%)]"
        style={{ background: PRESENCE_COLOR }}
      >
        {label} is working…
      </span>
    </motion.div>
  );
}
