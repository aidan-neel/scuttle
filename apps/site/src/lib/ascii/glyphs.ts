const BAR_LEVELS = ["░", "▒", "▒", "▓", "█"] as const;

export const asciiBar = (progress: number, cells: number): string => {
  const clamped = Math.min(1, Math.max(0, progress));
  const quarters = Math.round(clamped * cells * 4);
  let out = "";
  for (let cell = 0; cell < cells; cell += 1) {
    const level = Math.min(4, Math.max(0, quarters - cell * 4));
    out += BAR_LEVELS[level] ?? "█";
  }
  return out;
};

export const BRAILLE_DOT_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
] as const;

export const brailleChar = (mask: number): string => String.fromCodePoint(0x2800 + (mask & 0xff));

const SCRAMBLE_POOL = [
  ...Array.from({ length: 255 }, (_, index) => brailleChar(index + 1)),
  ..."░▒▓│┤┐└┴┬├─┼┘┌",
];

const hash = (a: number, b: number): number => {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43_758.5453;
  return value - Math.floor(value);
};

const SCRAMBLE_HOLD = 0.32;
const SCRAMBLE_STAGGER = 0.011;
const SCRAMBLE_RATE = 24;

export const scrambleGlyph = (
  slot: number,
  order: number,
  elapsed: number,
  seed: number,
): string | null => {
  if (elapsed >= SCRAMBLE_HOLD + order * SCRAMBLE_STAGGER) {
    return null;
  }
  const tick = Math.floor(Math.max(0, elapsed) * SCRAMBLE_RATE);
  const pick = Math.floor(hash(slot + seed, tick) * SCRAMBLE_POOL.length);
  return SCRAMBLE_POOL[pick] ?? "⠿";
};

export const scrambleDuration = (letters: number) =>
  SCRAMBLE_HOLD + Math.max(0, letters - 1) * SCRAMBLE_STAGGER;
