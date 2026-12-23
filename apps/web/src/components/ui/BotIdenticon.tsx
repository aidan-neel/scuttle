import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { useReducedMotion } from "motion/react";
import { useEffect, useId, useRef } from "react";
import type { BotMood } from "@/lib/botMood.ts";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import { useCelebratedMood } from "@/lib/useBotMood.ts";
import { cn } from "@/lib/utils";
import { botDitherUri, MARK_PATH } from "./ditherPixels.ts";

const SIZES = {
  sm: "size-4",
  row: "size-5",
  rail: "size-[1.375rem]",
  md: "size-6",
  chat: "size-7",
  lg: "size-8",
  xl: "size-16",
  hero: "size-20",
} as const;

export type BotIdenticonSize = keyof typeof SIZES;

const EYE_INK = "#0d0d0d";
const CENTER = 60;
const RADIUS = 42;
const EYE = { width: 11, height: 23, radius: 4.5 };
const HALF_GAP = 0.29;
const REACH = 320;
const FARTHEST_LOOK = 0.42;
const BLINK_MS = 160;
const SIDES = [-1, 1] as const;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function MoodEyes({ mood }: { readonly mood: BotMood }) {
  if (mood === "happy") {
    return (
      <g fill="none" stroke={EYE_INK} strokeLinecap="round" strokeWidth="7.5">
        {SIDES.map((side) => {
          const x = CENTER + side * 14;
          return <path key={side} d={`M${x - 7.5} 61q7.5 -16 15 0`} />;
        })}
      </g>
    );
  }
  if (mood === "sleeping" || mood === "offline") {
    return (
      <g fill="none" stroke={EYE_INK} strokeLinecap="round" strokeWidth="7">
        {SIDES.map((side) => {
          const x = CENTER + side * 13;
          return <path key={side} d={`M${x - 6} 61h12`} />;
        })}
      </g>
    );
  }
  if (mood === "error") {
    return (
      <g fill="none" stroke={EYE_INK} strokeLinecap="round" strokeWidth="6.5">
        {SIDES.map((side) => {
          const x = CENTER + side * 13;
          return <path key={side} d={`M${x - 5} 55l10 10M${x + 5} 55l-10 10`} />;
        })}
      </g>
    );
  }

  const pose =
    mood === "working" || mood === "thinking" || mood === "streaming" || mood === "compacting"
      ? { width: 11, height: 20, lookX: 7, lookY: 4 }
      : mood === "waiting"
        ? { width: 12.5, height: 25, lookX: 4, lookY: -6 }
        : { width: 11, height: 23, lookX: 0, lookY: 0 };

  return (
    <g fill={EYE_INK}>
      {SIDES.map((side) => (
        <rect
          key={side}
          height={pose.height}
          rx="4.5"
          width={pose.width}
          x={CENTER + pose.lookX + side * 12 - pose.width / 2}
          y={CENTER + pose.lookY - pose.height / 2}
        />
      ))}
    </g>
  );
}

function WatchingTiltedFace({
  color,
  mood,
  watching,
}: {
  readonly color: BotAvatar["color"];
  readonly mood: BotMood;
  readonly watching: boolean;
}) {
  const root = useRef<SVGSVGElement>(null);
  const eyes = useRef<Array<SVGRectElement | null>>([]);
  const clipId = `bot-face-${useId().replaceAll(":", "")}`;
  const trackPointer = watching && mood === "idle";
  const reduced = useReducedMotion() === true;
  const software = useSoftwareRenderer();
  const still = reduced || software;

  useEffect(() => {
    const svg = root.current;
    if (!svg || !trackPointer) return;

    const face = { x: 0, y: 0, velocityX: 0, velocityY: 0, targetX: 0, targetY: 0 };
    const SETTLE = 0.001;
    let frame = 0;
    let previous = 0;
    let blinkStart = Number.NEGATIVE_INFINITY;
    let blinkTimer: ReturnType<typeof setTimeout> | null = null;

    const draw = (now: number) => {
      const sinceBlink = now - blinkStart;
      const lid = sinceBlink < BLINK_MS ? 1 - 0.9 * Math.sin((sinceBlink / BLINK_MS) * Math.PI) : 1;
      const yaw = Math.asin(clamp(face.x, -0.92, 0.92));
      const pitch = -Math.asin(clamp(face.y, -0.92, 0.92));

      for (const [index, side] of [-HALF_GAP, HALF_GAP].entries()) {
        const rect = eyes.current[index];
        if (!rect) continue;
        const depth = Math.sqrt(1 - side * side);
        const x = side * Math.cos(yaw) + depth * Math.sin(yaw);
        const z = -side * Math.sin(yaw) + depth * Math.cos(yaw);
        const y = -z * Math.sin(pitch);
        const near = clamp(z * Math.cos(pitch), 0, 1);
        const scale = 0.45 + 0.55 * near;
        const width = EYE.width * scale * (0.7 + 0.3 * near);
        const height = Math.max(1, EYE.height * scale * lid);
        rect.setAttribute("x", (CENTER + x * RADIUS - width / 2).toFixed(2));
        rect.setAttribute("y", (CENTER + y * RADIUS - height / 2).toFixed(2));
        rect.setAttribute("width", width.toFixed(2));
        rect.setAttribute("height", height.toFixed(2));
        rect.setAttribute("rx", Math.min(EYE.radius, width / 2, height / 2).toFixed(2));
      }
    };

    const isSettled = (now: number) =>
      now - blinkStart >= BLINK_MS &&
      Math.abs(face.targetX - face.x) < SETTLE &&
      Math.abs(face.targetY - face.y) < SETTLE &&
      Math.abs(face.velocityX) < SETTLE &&
      Math.abs(face.velocityY) < SETTLE;

    const tick = (now: number) => {
      if (document.hidden) {
        frame = 0;
        previous = 0;
        return;
      }
      const elapsed = previous ? Math.min(2.5, (now - previous) / 16.67) : 1;
      previous = now;
      face.velocityX += ((face.targetX - face.x) * 0.06 - face.velocityX * 0.27) * elapsed;
      face.velocityY += ((face.targetY - face.y) * 0.06 - face.velocityY * 0.27) * elapsed;
      face.x += face.velocityX * elapsed;
      face.y += face.velocityY * elapsed;
      if (isSettled(now)) {
        face.x = face.targetX;
        face.y = face.targetY;
        face.velocityX = 0;
        face.velocityY = 0;
        draw(now);
        frame = 0;
        previous = 0;
        return;
      }
      draw(now);
      frame = requestAnimationFrame(tick);
    };

    const kick = () => {
      if (still) {
        face.x = face.targetX;
        face.y = face.targetY;
        draw(performance.now());
        return;
      }
      if (!frame && !document.hidden) {
        previous = 0;
        frame = requestAnimationFrame(tick);
      }
    };

    const scheduleBlink = (delayMs: number) => {
      if (still) return;
      blinkTimer = setTimeout(() => {
        blinkTimer = null;
        if (!document.hidden) {
          blinkStart = performance.now();
          kick();
        }
        scheduleBlink(2800 + Math.random() * 3600);
      }, delayMs);
    };

    const resume = () => {
      if (!document.hidden && !isSettled(performance.now())) kick();
    };
    const look = (event: PointerEvent) => {
      const box = svg.getBoundingClientRect();
      const dx = event.clientX - (box.left + box.width / 2);
      const dy = event.clientY - (box.top + box.height / 2);
      const distance = Math.hypot(dx, dy) || 1;
      const turn = FARTHEST_LOOK * Math.tanh(distance / REACH);
      face.targetX = (dx / distance) * turn;
      face.targetY = (dy / distance) * turn;
      kick();
    };
    const lookAhead = () => {
      face.targetX = 0;
      face.targetY = 0;
      kick();
    };

    draw(performance.now());
    scheduleBlink(2600);
    window.addEventListener("pointermove", look, { passive: true });
    document.documentElement.addEventListener("pointerleave", lookAhead);
    document.addEventListener("visibilitychange", resume);
    return () => {
      cancelAnimationFrame(frame);
      if (blinkTimer !== null) clearTimeout(blinkTimer);
      window.removeEventListener("pointermove", look);
      document.documentElement.removeEventListener("pointerleave", lookAhead);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [still, trackPointer]);

  return (
    <svg ref={root} aria-hidden="true" viewBox="14 14 92 92" className="block size-full">
      <clipPath id={clipId}>
        <path d={MARK_PATH} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <image
          className="pixelated"
          height="92"
          href={botDitherUri(color, 30)}
          width="92"
          x="14"
          y="14"
        />
      </g>
      <g transform={`rotate(10 ${CENTER} ${CENTER})`}>
        {trackPointer ? (
          <g fill={EYE_INK}>
            {[0, 1].map((index) => (
              <rect
                key={index}
                x={CENTER + (index === 0 ? -12 : 12) - EYE.width / 2}
                y={CENTER - EYE.height / 2}
                width={EYE.width}
                height={EYE.height}
                rx={EYE.radius}
                ref={(el) => {
                  eyes.current[index] = el;
                }}
              />
            ))}
          </g>
        ) : (
          <MoodEyes mood={mood} />
        )}
      </g>
    </svg>
  );
}

interface BotIdenticonProps {
  readonly avatar: BotAvatar;
  readonly size: BotIdenticonSize;
  readonly mood?: BotMood | undefined;
  readonly label?: string | undefined;
  readonly watching?: boolean | undefined;
  readonly className?: string | undefined;
}

export function BotIdenticon({
  avatar,
  size,
  mood = "idle",
  label,
  watching = false,
  className,
}: BotIdenticonProps) {
  const shown = useCelebratedMood(mood);
  const large = size === "xl" || size === "hero";

  return (
    <span
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      data-shape={avatar.shape}
      data-color={avatar.color}
      data-mood={shown}
      className={cn(
        "bot-identicon relative block shrink-0 select-none",
        !large && "overflow-hidden rounded-[28%]",
        SIZES[size],
        className,
      )}
    >
      {large ? (
        <WatchingTiltedFace color={avatar.color} mood={shown} watching={watching} />
      ) : (
        <>
          <img alt="" src={botDitherUri(avatar.color, 20)} className="pixelated block size-full" />
          <svg
            aria-hidden="true"
            viewBox="14 14 92 92"
            className="pointer-events-none absolute inset-0 size-full"
          >
            <MoodEyes mood={shown} />
          </svg>
        </>
      )}
    </span>
  );
}
