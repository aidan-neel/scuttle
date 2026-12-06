const AXIS_INTERVALS = 3;
const EMPTY_STEP = 1000;
const STEP_MULTIPLIERS = [1, 2, 2.5, 5, 10] as const;

const niceStep = (rawStep: number): number => {
  const exp = 10 ** Math.floor(Math.log10(rawStep));
  const scaled = rawStep / exp;
  const multiplier = STEP_MULTIPLIERS.find((candidate) => candidate >= scaled) ?? 10;
  return multiplier * exp;
};

/** Ticks at round steps, so every label is a value people would write down, and the top tick covers the peak. */
export const axisTicks = (
  peak: number,
): { readonly max: number; readonly ticks: ReadonlyArray<number> } => {
  const step = peak > 0 ? niceStep(peak / AXIS_INTERVALS) : EMPTY_STEP;
  const ticks = Array.from({ length: AXIS_INTERVALS + 1 }, (_, index) => index * step);
  return { max: step * AXIS_INTERVALS, ticks };
};
