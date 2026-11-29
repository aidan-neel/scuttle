export const HORIZON = {
  cell: 2,
  fps: 30,
  fallbackFps: 12,
  intensity: 0.62,
  revealSeconds: 1.6,
  speed: 0.26,
  stillTime: 4.2,
} as const;

interface SwellTerm {
  readonly wave: "sin" | "cos";
  readonly amplitude: number;
  readonly frequency: number;
  readonly drift: number;
  readonly phase: number;
}

interface Swell {
  readonly base: number;
  readonly terms: readonly [SwellTerm, SwellTerm];
  readonly noise: string;
}

export const SWELLS: readonly [Swell, Swell, Swell] = [
  {
    base: 0.24,
    noise: "(flow - 0.5) * 0.11",
    terms: [
      { amplitude: 0.085, drift: 0.88, frequency: 1.65, phase: 0, wave: "sin" },
      { amplitude: 0.045, drift: -0.64, frequency: 3.05, phase: 0, wave: "cos" },
    ],
  },
  {
    base: 0.41,
    noise: "mist",
    terms: [
      { amplitude: 0.092, drift: -0.72, frequency: 1.2, phase: 1.7, wave: "sin" },
      { amplitude: 0.04, drift: 0.94, frequency: 2.55, phase: 0, wave: "sin" },
    ],
  },
  {
    base: 0.57,
    noise: "(flow - 0.5) * 0.085",
    terms: [
      { amplitude: 0.072, drift: 0.56, frequency: 0.95, phase: -0.9, wave: "cos" },
      { amplitude: 0.035, drift: -0.8, frequency: 2.1, phase: 0, wave: "sin" },
    ],
  },
];

const glslNumber = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

const termGlsl = ({ wave, amplitude, frequency, drift, phase }: SwellTerm) =>
  `${glslNumber(amplitude)} * ${wave}(p.x * ${glslNumber(frequency)} + t * ${glslNumber(drift)} + ${glslNumber(phase)})`;

export const swellGlsl = ({ base, terms, noise }: Swell): string =>
  `${glslNumber(base)} + ${termGlsl(terms[0])} + ${termGlsl(terms[1])} + ${noise}`;

const termValue = ({ wave, amplitude, frequency, drift, phase }: SwellTerm, x: number, t: number) =>
  amplitude * (wave === "sin" ? Math.sin : Math.cos)(x * frequency + t * drift + phase);

export const swellY = (swell: Swell, x: number, t: number): number =>
  swell.base + termValue(swell.terms[0], x, t) + termValue(swell.terms[1], x, t);

export const fieldTime = (clockSeconds: number, still: boolean): number =>
  still && clockSeconds === 0 ? HORIZON.stillTime : clockSeconds * HORIZON.speed;

export const revealProgress = (t: number, instant: boolean, delay: number): number => {
  const duration = HORIZON.revealSeconds * HORIZON.speed;
  const raw = instant ? 1 : Math.min(1, Math.max(0, t / duration));
  const inverse = 1 - raw;
  const eased = raw * 0.45 + (1 - inverse * inverse * inverse) * 0.55;
  const edge = Math.min(1, Math.max(0, (eased - delay) / 0.56));
  return edge * edge * (3 - 2 * edge);
};

const smoothstep = (from: number, to: number, value: number) => {
  const x = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return x * x * (3 - 2 * x);
};

const BODY = [
  { above: 0.14, below: 0.22, weight: 0.42, crest: 0.54, sharp: 18 },
  { above: 0.16, below: 0.24, weight: 0.32, crest: 0.48, sharp: 16 },
  { above: 0.18, below: 0.24, weight: 0.22, crest: 0.38, sharp: 14 },
] as const;

export const horizonTone = (u: number, v: number, aspect: number, t: number, instant: boolean) => {
  const x = (u - 0.5) * aspect;
  let bodies = 0;
  let crests = 0;
  for (const [index, swell] of SWELLS.entries()) {
    const shape = BODY[index];
    if (!shape) {
      continue;
    }
    const y = swellY(swell, x, t);
    bodies += smoothstep(y + shape.above, y - shape.below, v) * shape.weight;
    crests += Math.exp(-Math.abs(v - y) * shape.sharp) * shape.crest;
  }
  const shimmer = 0.74 + 0.26 * Math.sin(x * 4.4 - t * 1.5 + 1.9);
  const spread = 0.58 + 0.42 * Math.exp(-x * x * 0.4);
  const delay = Math.min(0.44, Math.max(0, v * 0.44));
  return (
    HORIZON.intensity * (bodies + crests * shimmer) * spread * revealProgress(t, instant, delay)
  );
};
