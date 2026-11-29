export type Rgb = readonly [number, number, number];

const HEX = /^#([0-9a-f]{6})$/i;

export const parseHex = (value: string): Rgb => {
  const match = HEX.exec(value.trim());
  const digits = match?.[1];
  if (!digits) {
    throw new Error(`Expected a #rrggbb colour for the horizon palette, got "${value}".`);
  }
  const channel = (offset: number) => Number.parseInt(digits.slice(offset, offset + 2), 16);
  return [channel(0), channel(2), channel(4)];
};
