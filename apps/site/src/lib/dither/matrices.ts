import { BLUE_NOISE_64_BASE64 } from "@/lib/dither/blueNoise";

export interface ThresholdMap {
  readonly size: number;
  readonly ranks: Uint8Array;
  readonly steps: number;
  readonly thresholds: Float32Array;
}

const fromRanks = (size: number, ranks: Uint8Array, steps: number): ThresholdMap => ({
  ranks,
  size,
  steps,
  thresholds: Float32Array.from(ranks, (rank) => (rank + 0.5) / steps),
});

const bayerRanks = (size: number): Uint8Array => {
  const ranks = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let rank = 0;
      for (let bit = 1; bit < size; bit *= 2) {
        const xBit = Math.floor(x / bit) % 2;
        const yBit = Math.floor(y / bit) % 2;
        rank = rank * 4 + 2 * ((xBit + yBit) % 2) + yBit;
      }
      ranks[y * size + x] = rank;
    }
  }
  return ranks;
};

const decodeBase64 = (value: string): Uint8Array =>
  Uint8Array.from(atob(value), (char) => char.codePointAt(0) ?? 0);

export const BAYER_8: ThresholdMap = fromRanks(8, bayerRanks(8), 64);

export const BLUE_NOISE_64: ThresholdMap = fromRanks(64, decodeBase64(BLUE_NOISE_64_BASE64), 256);

const wrap = (value: number, size: number) => ((Math.floor(value) % size) + size) % size;

export const thresholdAt = (map: ThresholdMap, x: number, y: number): number =>
  map.thresholds[wrap(y, map.size) * map.size + wrap(x, map.size)] ?? 0;
