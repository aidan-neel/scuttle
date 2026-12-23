/** The height a bar rests at, as a share of its full height, so silence still reads as a line. */
export const WAVEFORM_REST = 0.14;

const EDGE_FALLOFF = 0.6;
const ATTACK_MS = 55;
const RELEASE_MS = 190;
const SETTLED = 0.004;
// A tab that was hidden resumes with one huge frame, which would otherwise jump to the end.
const LONGEST_FRAME_MS = 50;

type Heights = ReadonlyArray<number>;

/**
 * Bar heights from 0 to 1 for a waveform that ripples out from its centre: the newest level sits
 * in the middle and older ones move towards both edges. Each bar blends with its neighbours, so
 * one loud sample swells instead of spiking.
 */
export function waveformHeights(levels: ReadonlyArray<number>, bars: number): Heights {
  const reach = Math.ceil(bars / 2);
  const levelAt = (age: number) => levels[levels.length - 1 - Math.abs(age)] ?? 0;

  return Array.from({ length: bars }, (_, index) => {
    const age = Math.floor(Math.abs(index - (bars - 1) / 2));
    const smoothed = (levelAt(age - 1) + 2 * levelAt(age) + levelAt(age + 1)) / 4;
    const weight = 1 - EDGE_FALLOFF * (age / reach) ** 2;
    return WAVEFORM_REST + (1 - WAVEFORM_REST) * Math.min(1, smoothed) * weight;
  });
}

/** Moves each bar part of the way to its target: quickly up with a voice, slowly down after it. */
export const easeHeights = (from: Heights, to: Heights, elapsedMs: number): Heights =>
  from.map((height, index) => {
    const target = to[index] ?? WAVEFORM_REST;
    const distance = target - height;
    if (Math.abs(distance) < SETTLED) return target;
    return height + distance * (1 - Math.exp(-elapsedMs / (distance > 0 ? ATTACK_MS : RELEASE_MS)));
  });

export interface WaveformFrames {
  readonly now: () => number;
  readonly request: (step: (now: number) => void) => number;
  readonly cancel: (frame: number) => void;
}

const BROWSER_FRAMES: WaveformFrames = {
  now: () => performance.now(),
  request: (step) => requestAnimationFrame(step),
  cancel: (frame) => cancelAnimationFrame(frame),
};

/** Eases bars towards each new set of levels, and stops asking for frames once they arrive. */
export function createWaveformMotion(
  bars: number,
  paint: (heights: Heights) => void,
  frames: WaveformFrames = BROWSER_FRAMES,
) {
  let heights = waveformHeights([], bars);
  let target = heights;
  let frame: number | null = null;
  let paintedAt = 0;

  const step = (now: number) => {
    heights = easeHeights(
      heights,
      target,
      Math.min(LONGEST_FRAME_MS, Math.max(0, now - paintedAt)),
    );
    paintedAt = now;
    paint(heights);
    const arrived = heights.every((height, index) => height === target[index]);
    frame = arrived ? null : frames.request(step);
  };

  return {
    follow: (levels: ReadonlyArray<number>) => {
      target = waveformHeights(levels, bars);
      if (frame !== null) return;
      paintedAt = frames.now();
      frame = frames.request(step);
    },
    stop: () => {
      if (frame !== null) frames.cancel(frame);
      frame = null;
    },
  };
}
