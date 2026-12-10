import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { easeOut, spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";

export const SCUTTLE_MARK_PATH =
  "M27.096 33.24L27.096 33.24Q32.028 13.452 51.828 18.384L86.76 27.096Q106.548 32.028 101.616 51.828L92.904 86.76Q87.972 106.548 68.172 101.616L33.24 92.904Q13.452 87.972 18.384 68.172Z";

const EYE = { height: 22.845, radius: 4.5, width: 10.821 } as const;

function ScuttleMark({ className, animated = false }: { className?: string; animated?: boolean }) {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      aria-hidden
      data-scuttle-mark=""
      className={cn("shrink-0", className)}
    >
      <g className={animated ? "bi-figure" : undefined}>
        <path d={SCUTTLE_MARK_PATH} style={{ fill: "var(--color-fg)" }} />
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          {...(animated
            ? {
                initial: { x: -3, y: 2, scaleY: 0.2 },
                animate: { x: 0, y: 0, scaleY: 1 },
                transition: { type: "spring", stiffness: 260, damping: 16, delay: 0.12 },
              }
            : {})}
        >
          <g className={animated ? "bi-gaze" : undefined}>
            <g transform="translate(55 47)" style={{ fill: "var(--brand-mark-eye)" }}>
              <rect
                x="-4.905"
                y="-3.705"
                width={EYE.width}
                height={EYE.height}
                rx={EYE.radius}
                transform="translate(-0.15 1.74) rotate(10)"
              />
              <rect
                x="19.035"
                y="-4.401"
                width={EYE.width}
                height={EYE.height}
                rx={EYE.radius}
                transform="translate(0.15 -1.74) rotate(10)"
              />
            </g>
          </g>
        </motion.g>
      </g>
    </svg>
  );
}

function ScuttleWordmark({ animated = false }: { animated?: boolean }) {
  return (
    <motion.span
      aria-hidden
      className="shrink-0 font-brand text-[1em] leading-[1.25em] font-[500] tracking-[-0.02em]"
      {...(animated
        ? {
            initial: { opacity: 0, x: -8, filter: "blur(3px)" },
            animate: { opacity: 1, x: 0, filter: "blur(0px)" },
            transition: { ...spring.gentle, delay: 0.06 },
          }
        : {})}
    >
      scuttle
    </motion.span>
  );
}

export function ScuttleLogo({
  className,
  animated = false,
  wordmark = true,
}: {
  className?: string;
  animated?: boolean;
  wordmark?: boolean;
}) {
  const reducedMotion = useReducedMotion() === true;
  const playMotion = animated && !reducedMotion && !isSoftwareRenderer();
  const [wiggling, setWiggling] = useState(false);

  useEffect(() => {
    if (!wiggling) return;
    const timer = setTimeout(() => setWiggling(false), 620);
    return () => clearTimeout(timer);
  }, [wiggling]);

  const mark = <ScuttleMark animated={playMotion} className="size-[1.5em]" />;

  return (
    <span
      role="img"
      aria-label="Scuttle"
      onPointerEnter={playMotion ? () => setWiggling(true) : undefined}
      data-mood={playMotion ? "idle" : undefined}
      data-lively={playMotion ? "" : undefined}
      data-wiggling={playMotion && wiggling ? "" : undefined}
      className={cn(
        "flex items-center gap-[0.25em] text-base",
        playMotion && "scuttle-logo cursor-default select-none",
        className,
      )}
    >
      {playMotion ? (
        <motion.span
          initial={{ y: 18, scaleX: 0.65, scaleY: 1.25, rotate: -14, opacity: 0 }}
          animate={{ y: 0, scaleX: 1, scaleY: 1, rotate: 0, opacity: 1 }}
          transition={{
            type: "spring",
            stiffness: 340,
            damping: 13,
            mass: 0.85,
            opacity: { duration: 0.2, ease: easeOut },
          }}
          style={{ transformOrigin: "50% 100%" }}
          className="inline-flex shrink-0"
        >
          {mark}
        </motion.span>
      ) : (
        mark
      )}
      {wordmark && <ScuttleWordmark animated={playMotion} />}
    </span>
  );
}
