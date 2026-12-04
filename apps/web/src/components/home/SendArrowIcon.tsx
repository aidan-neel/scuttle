const COLUMN = 12;
const STEP = 4.5;
const DOT_RADIUS = 1.55;

const SHAFT = [-2, -1, 0, 1, 2].map((row) => [COLUMN, COLUMN + row * STEP] as const);
const HEAD = [
  [COLUMN - STEP, COLUMN - STEP],
  [COLUMN + STEP, COLUMN - STEP],
  [COLUMN - 2 * STEP, COLUMN],
  [COLUMN + 2 * STEP, COLUMN],
] as const;

export function SendArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden data-send-arrow="">
      {[...SHAFT, ...HEAD].map(([cx, cy]) => (
        <circle key={`${cx}:${cy}`} cx={cx} cy={cy} r={DOT_RADIUS} />
      ))}
    </svg>
  );
}
