import type { EffortLevel } from "@scuttle/contracts";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { EFFORT_LABELS } from "@/lib/format.ts";
import { cn } from "@/lib/utils";

interface ReasoningSliderProps {
  readonly efforts: ReadonlyArray<EffortLevel>;
  readonly value: EffortLevel;
  readonly onChange: (effort: EffortLevel) => void;
}

/** How far the rail runs past the first and last stops, so the thumb covers its ends. */
const RAIL_OVERHANG = "0.3125rem";

const indexForKey = (key: string, index: number, last: number): number | null => {
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(last, index + 1);
    case "ArrowLeft":
    case "ArrowDown":
      return Math.max(0, index - 1);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
};

export function ReasoningSlider({ efforts, value, onChange }: ReasoningSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const last = efforts.length - 1;
  const index = Math.max(0, efforts.indexOf(value));
  const levelOf = (stop: number) => (last === 0 ? 1 : stop / last);
  const level = levelOf(index);

  const moveTo = (nextIndex: number) => {
    const next = efforts[nextIndex];
    if (next !== undefined && next !== value) onChange(next);
  };

  const moveToPointer = (event: PointerEvent<HTMLDivElement>) => {
    const track = trackRef.current?.getBoundingClientRect();
    if (track === undefined || track.width === 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - track.left) / track.width));
    moveTo(Math.round(ratio * last));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    moveToPointer(event);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) moveToPointer(event);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const nextIndex = indexForKey(event.key, index, last);
    if (nextIndex === null) return;
    event.preventDefault();
    moveTo(nextIndex);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Reasoning effort"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={index}
      aria-valuetext={EFFORT_LABELS[value]}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
      className="min-w-0 flex-1 cursor-pointer touch-none rounded-chip px-[0.3125rem] py-3 outline-none select-none focus-visible:shadow-focus"
    >
      <div ref={trackRef} className="relative h-1">
        <span className="absolute inset-y-0 -inset-x-[0.3125rem] rounded-[0.125rem] bg-(--wash-strong)" />
        <span
          style={{ width: `calc((100% + ${RAIL_OVERHANG}) * ${level} + ${RAIL_OVERHANG})` }}
          className="absolute inset-y-0 -left-[0.3125rem] rounded-[0.125rem] bg-primary transition-[width] duration-180 ease-out-quint"
        />
        {efforts.map((effort, stop) => (
          <span
            key={effort}
            style={{ left: `${levelOf(stop) * 100}%` }}
            className={cn(
              "absolute top-px size-0.5 -translate-x-1/2 rounded-full",
              stop < index ? "bg-on-primary/40" : "bg-fg/35",
            )}
          />
        ))}
        <span
          style={{ left: `${level * 100}%` }}
          className="absolute -top-1.5 -ml-[0.3125rem] h-4 w-2.5 rounded-[0.25rem] bg-switch-thumb shadow-[inset_0_0_0_1px_var(--color-edge-strong),0_0_0_3px_var(--color-menu)] transition-[left] duration-180 ease-out-quint"
        />
      </div>
    </div>
  );
}
