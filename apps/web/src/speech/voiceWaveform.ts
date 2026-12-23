/** The height a bar rests at, as a share of its full height, so silence still reads as a line. */
export const WAVEFORM_REST = 0.14;

const EDGE_FALLOFF = 0.6;

/**
 * Bar heights from 0 to 1 for a waveform that ripples out from its centre: the newest level sits
 * in the middle and older ones move towards both edges. Each bar blends with its neighbours, so
 * one loud sample swells instead of spiking.
 */
export function waveformHeights(
  levels: ReadonlyArray<number>,
  bars: number,
): ReadonlyArray<number> {
  const reach = Math.ceil(bars / 2);
  const levelAt = (age: number) => levels[levels.length - 1 - Math.abs(age)] ?? 0;

  return Array.from({ length: bars }, (_, index) => {
    const age = Math.floor(Math.abs(index - (bars - 1) / 2));
    const smoothed = (levelAt(age - 1) + 2 * levelAt(age) + levelAt(age + 1)) / 4;
    const weight = 1 - EDGE_FALLOFF * (age / reach) ** 2;
    return WAVEFORM_REST + (1 - WAVEFORM_REST) * Math.min(1, smoothed) * weight;
  });
}
