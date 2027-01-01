import { cn } from "@/lib/utils";

const PITCH = 4;
const BOX = 12;
const STILL_FRAME = [0.95, 0.55, 0.25, 0.7, 1, 0.5, 0.25, 0.75, 0.95];
const FRAMES = [0, 1, 2];

const dotsInFrame = (frame: number) =>
  STILL_FRAME.map((_, index) => {
    const column = index % 3;
    const row = Math.floor(index / 3);
    return {
      key: `${frame}-${index}`,
      x: frame * BOX + column * PITCH + 1,
      y: row * PITCH + 1,
      opacity: STILL_FRAME[row * 3 + ((column - frame + 3) % 3)],
    };
  });

const DOTS = FRAMES.flatMap(dotsInFrame);

export function WorkingDots({
  label,
  className,
}: {
  readonly label?: string;
  readonly className?: string;
}) {
  return (
    <span
      className={cn(
        "working-dots inline-block size-3 shrink-0 overflow-hidden text-fg-muted",
        className,
      )}
      {...(label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
    >
      <svg
        aria-hidden
        viewBox={`0 0 ${BOX * FRAMES.length} ${BOX}`}
        fill="currentColor"
        className="block h-3 w-9 max-w-none"
      >
        {DOTS.map((dot) => (
          <rect
            key={dot.key}
            x={dot.x}
            y={dot.y}
            width="2"
            height="2"
            rx="0.6"
            opacity={dot.opacity}
          />
        ))}
      </svg>
    </span>
  );
}
