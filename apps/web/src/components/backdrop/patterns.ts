import * as Schema from "effect/Schema";

export const RANDOM_PATTERNS = [
  "tide",
  "contours",
  "flow-field",
  "ridgelines",
  "beams",
  "nautilus",
  "sonar",
  "kelp",
  "sunlit-water",
] as const;
export const DitherPattern = Schema.Literals(["fade", ...RANDOM_PATTERNS]);
export const DitherChoice = Schema.Literals(["random", ...DitherPattern.literals]);
export type DitherPattern = typeof DitherPattern.Type;

export const PATTERNS = {
  fade: { label: "Dither fade", dark: "#54dbcd", light: "#168d88" },
  tide: { label: "Tide", dark: "#67cfb9", light: "#15786f" },
  contours: { label: "Contours", dark: "#6bdbc2", light: "#19766c" },
  "flow-field": { label: "Flow field", dark: "#75caff", light: "#236b9e" },
  ridgelines: { label: "Ridgelines", dark: "#d7a0ff", light: "#8256ac" },
  beams: { label: "Beams", dark: "#ffb568", light: "#a15513" },
  nautilus: { label: "Nautilus", dark: "#ff9984", light: "#af4738" },
  sonar: { label: "Sonar", dark: "#9edb7a", light: "#427025" },
  kelp: { label: "Kelp", dark: "#5ad9a4", light: "#197859" },
  "sunlit-water": { label: "Sunlit water", dark: "#62e0fa", light: "#087ca0" },
} satisfies Record<DitherPattern, { label: string; dark: string; light: string }>;

export const PATTERN_OPTIONS = DitherChoice.literals.map((value) => ({
  value,
  label: value === "random" ? "Random" : PATTERNS[value].label,
}));

export const BACKGROUND_KEYWORDS = [
  "backdrop",
  "backdrop style",
  "glyph art",
  "ascii",
  "dither",
  "bayer",
  "corners",
  ...PATTERN_OPTIONS.map(({ label }) => label.toLowerCase()),
  "pattern",
];
