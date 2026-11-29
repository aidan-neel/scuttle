import { describe, expect, test } from "bun:test";
import { concatPcm, createPcmResampler, rmsLevel } from "@/speech/pcmResampler.ts";

const sine = (rate: number, freq: number, samples: number, amplitude = 0.5) =>
  Float32Array.from(
    { length: samples },
    (_, i) => amplitude * Math.sin((2 * Math.PI * freq * i) / rate),
  );

const peak = (pcm: Float32Array) => pcm.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

describe("createPcmResampler", () => {
  test("downsamples 48 kHz to 16 kHz by averaging each three-sample window", () => {
    const resampler = createPcmResampler(48_000, 16_000);
    const out = resampler.push(Float32Array.of(0, 0.3, 0.6, 0.9, 0.9, 0.9));
    expect(Array.from(out).map((v) => Number(v.toFixed(4)))).toEqual([0.3, 0.9]);
    expect(resampler.flush()).toHaveLength(0);
  });

  test("keeps output length and speech-band amplitude across many small chunks", () => {
    const resampler = createPcmResampler(48_000, 16_000);
    const input = sine(48_000, 440, 48_000);
    const chunks: Float32Array[] = [];
    for (let at = 0; at < input.length; at += 128)
      chunks.push(resampler.push(input.subarray(at, at + 128)));
    chunks.push(resampler.flush());
    const out = concatPcm(chunks);
    expect(out.length).toBe(16_000);
    expect(peak(out)).toBeGreaterThan(0.48);
    expect(peak(out)).toBeLessThanOrEqual(0.5);
    const reference = sine(16_000, 440, 16_000);
    const error =
      out.reduce((sum, value, i) => sum + Math.abs(value - reference[i]!), 0) / out.length;
    expect(error).toBeLessThan(0.02);
  });

  test("handles non-integer ratios such as 44.1 kHz without losing samples", () => {
    const resampler = createPcmResampler(44_100, 16_000);
    const out = concatPcm([resampler.push(new Float32Array(44_100).fill(0.25)), resampler.flush()]);
    expect(Math.abs(out.length - 16_000)).toBeLessThanOrEqual(1);
    expect(out.every((v) => Math.abs(v - 0.25) < 1e-5)).toBe(true);
  });

  test("passes 16 kHz audio through unchanged as a copy", () => {
    const resampler = createPcmResampler(16_000, 16_000);
    const input = Float32Array.of(0.1, -0.2, 0.3);
    const out = resampler.push(input);
    expect(Array.from(out)).toEqual(Array.from(input));
    expect(out).not.toBe(input);
    expect(resampler.flush()).toHaveLength(0);
  });

  test("flush emits the partial trailing window then resets", () => {
    const resampler = createPcmResampler(48_000, 16_000);
    expect(resampler.push(Float32Array.of(0.6, 0.6, 0.6, 0.3))).toHaveLength(1);
    expect(Array.from(resampler.flush()).map((v) => Number(v.toFixed(4)))).toEqual([0.3]);
    expect(resampler.flush()).toHaveLength(0);
  });

  test("rejects invalid sample rates", () => {
    expect(() => createPcmResampler(0, 16_000)).toThrow("Invalid resample rates");
  });
});

describe("rmsLevel", () => {
  test("maps silence to 0 and full-scale audio to 1", () => {
    expect(rmsLevel(new Float32Array(64))).toBe(0);
    expect(rmsLevel(new Float32Array(64).fill(1))).toBe(1);
    const quiet = rmsLevel(new Float32Array(64).fill(0.01));
    expect(quiet).toBeGreaterThan(0);
    expect(quiet).toBeLessThan(0.5);
  });
});
