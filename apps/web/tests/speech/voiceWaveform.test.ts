import { describe, expect, test } from "bun:test";
import { WAVEFORM_REST, waveformHeights } from "../../src/speech/voiceWaveform.ts";

const BARS = 21;
const CENTRE = 10;

describe("waveformHeights", () => {
  test("rests on a visible line in silence and before any level arrives", () => {
    const resting = Array.from({ length: BARS }, () => WAVEFORM_REST);

    expect(waveformHeights([], BARS)).toEqual(resting);
    expect(waveformHeights([0, 0, 0], BARS)).toEqual(resting);
  });

  test("mirrors around the centre, where the newest level sits", () => {
    const heights = waveformHeights([0, 0, 0, 0, 0.9], BARS);

    expect(heights).toEqual([...heights].reverse());
    expect(Math.max(...heights)).toBe(heights[CENTRE] ?? 0);
  });

  test("spreads one loud sample over its neighbours instead of spiking", () => {
    const heights = waveformHeights([0, 0, 0, 0, 0, 1, 0, 0, 0], BARS);
    const [before = 0, peak = 0, after = 0] = heights.slice(CENTRE + 2, CENTRE + 5);

    expect(peak).toBeLessThan(0.6);
    expect(before).toBeGreaterThan(WAVEFORM_REST);
    expect(after).toBeGreaterThan(WAVEFORM_REST);
  });

  test("never leaves the bar, however loud the input", () => {
    for (const height of waveformHeights(
      Array.from({ length: 40 }, () => 4),
      BARS,
    )) {
      expect(height).toBeGreaterThanOrEqual(WAVEFORM_REST);
      expect(height).toBeLessThanOrEqual(1);
    }
  });
});
