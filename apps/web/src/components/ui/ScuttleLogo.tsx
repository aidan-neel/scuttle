import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import { easeOut, spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";

const WORDMARK_PATH =
  "M26.06 40.11A11.5 8.6 0 1 0 17 54A12.5 8.6 0 1 1 7.15 67.89M75.48 42.49A17.2 17.2 0 1 0 75.48 65.51M93.4 38V56A14 14 0 0 0 121.4 56V38M121.4 56V70M147.9 24V62A8 8 0 0 0 155.9 70M177.9 24V62A8 8 0 0 0 185.9 70M205.4 16V70M226.9 52.5H261.3A17.2 17.2 0 1 0 257.28 65.06M139.9 38H185.9";

function ScuttleMark({ className, animated = false }: { className?: string; animated?: boolean }) {
  // Raw useId output contains characters that break url(#id) references.
  const id = `scuttle-mark-${useId().replace(/[^\w-]/g, "")}`;
  const cutoutId = `${id}-cutout`;
  const shadowId = `${id}-shadow`;
  const gradientId = `${id}-fill`;

  return (
    <svg viewBox="18 20 88 88" fill="none" aria-hidden className={cn("shrink-0", className)}>
      <defs>
        <mask id={cutoutId} maskUnits="userSpaceOnUse" x="18" y="20" width="88" height="88">
          <rect x="18" y="20" width="88" height="88" fill="#fff" />
          <path d="M-10 56H44M-10 76H34" stroke="#000" strokeWidth="9" strokeLinecap="round" />
        </mask>
        <mask id={shadowId} maskUnits="userSpaceOnUse" x="18" y="20" width="88" height="88">
          <circle cx="62" cy="64" r="44" fill="#fff" />
          <circle cx="57" cy="56" r="44" fill="#000" />
        </mask>
        <linearGradient
          id={gradientId}
          x1="0"
          y1="20"
          x2="0"
          y2="108"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="var(--brand-mark-top, #f4f4f6)" />
          <stop offset="1" stopColor="var(--brand-mark-bottom, #c8c9d0)" />
        </linearGradient>
      </defs>
      <g className={animated ? "bi-figure" : undefined}>
        <g mask={`url(#${cutoutId})`}>
          <circle cx="62" cy="64" r="44" fill={`url(#${gradientId})`} />
          <rect
            x="18"
            y="20"
            width="88"
            height="88"
            opacity="0.45"
            mask={`url(#${shadowId})`}
            style={{ fill: "var(--brand-mark-shadow, #6e707a)" }}
          />
          <path
            d="M32.56 47A34 34 0 0 1 46.04 33.98"
            stroke="#ffffff"
            strokeWidth="6.5"
            strokeLinecap="round"
            style={{ opacity: "var(--brand-mark-highlight-opacity, 0.72)" }}
          />
          <circle
            cx="54.93"
            cy="30.74"
            r="3.3"
            fill="#ffffff"
            style={{ opacity: "var(--brand-mark-highlight-opacity, 0.72)" }}
          />
        </g>
        <motion.g
          style={{ transformOrigin: "87px 58px" }}
          {...(animated
            ? {
                initial: { x: -3, y: 2, scaleY: 0.2 },
                animate: { x: 0, y: 0, scaleY: 1 },
                transition: { type: "spring", stiffness: 260, damping: 16, delay: 0.12 },
              }
            : {})}
        >
          <g className={animated ? "bi-gaze" : undefined}>
            <ellipse cx="79" cy="58" rx="6.5" ry="7.8" fill="#09090a" />
            <ellipse cx="95" cy="58" rx="6.5" ry="7.8" fill="#09090a" />
            <circle cx="81" cy="54.8" r="2.4" fill="#ffffff" />
            <circle cx="97" cy="54.8" r="2.4" fill="#ffffff" />
          </g>
        </motion.g>
      </g>
    </svg>
  );
}

function ScuttleWordmark({
  className,
  animated = false,
}: {
  className?: string;
  animated?: boolean;
}) {
  return (
    <motion.svg
      viewBox="0 11 266 65"
      fill="none"
      strokeWidth="9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn("shrink-0", className)}
      {...(animated
        ? {
            initial: { opacity: 0, x: -8, filter: "blur(3px)" },
            animate: { opacity: 1, x: 0, filter: "blur(0px)" },
            transition: { ...spring.gentle, delay: 0.06 },
          }
        : {})}
    >
      <motion.path
        d={WORDMARK_PATH}
        stroke="currentColor"
        {...(animated
          ? {
              initial: { pathLength: 0 },
              animate: { pathLength: 1 },
              transition: { duration: 0.52, delay: 0.06, ease: easeOut },
            }
          : {})}
      />
    </motion.svg>
  );
}

export function ScuttleLogo({
  className,
  markClassName,
  wordmarkClassName,
  animated = false,
}: {
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
  animated?: boolean;
}) {
  const reducedMotion = useReducedMotion() === true;
  const playMotion = animated && !reducedMotion && !isSoftwareRenderer();
  const [wiggling, setWiggling] = useState(false);

  useEffect(() => {
    if (!wiggling) return;
    const timer = setTimeout(() => setWiggling(false), 620);
    return () => clearTimeout(timer);
  }, [wiggling]);

  const mark = (
    <ScuttleMark animated={playMotion} className={cn("size-5 translate-y-0.5", markClassName)} />
  );

  return (
    <span
      role="img"
      aria-label="Scuttle"
      onPointerEnter={playMotion ? () => setWiggling(true) : undefined}
      data-mood={playMotion ? "idle" : undefined}
      data-lively={playMotion ? "" : undefined}
      data-wiggling={playMotion && wiggling ? "" : undefined}
      className={cn(
        "flex items-center gap-2",
        playMotion && "bot-identicon cursor-default select-none",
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
      <ScuttleWordmark
        animated={playMotion}
        className={cn("h-[0.9375rem] w-auto", wordmarkClassName)}
      />
    </span>
  );
}
