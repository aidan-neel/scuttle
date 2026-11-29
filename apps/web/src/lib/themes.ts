import * as Schema from "effect/Schema";
import type { DitherPalette } from "@/lib/dither";

export const ThemeId = Schema.Literals([
  "obsidian",
  "midnight",
  "nord",
  "espresso",
  "daylight",
  "paper",
]);
export type ThemeId = typeof ThemeId.Type;

export type ThemeAppearance = "dark" | "light";

export interface ThemeSwatch {
  readonly chrome: string;
  readonly canvas: string;
  readonly canvasEdge: string;
  readonly panel: string;
  readonly fg: string;
  readonly fgMuted: string;
  readonly primary: string;
  readonly line: string;
}

export interface ThemeDefinition {
  readonly id: ThemeId;
  readonly name: string;
  readonly description: string;
  readonly appearance: ThemeAppearance;
  readonly swatch: ThemeSwatch;
  readonly ditherPalette: DitherPalette;
}

export const DEFAULT_THEME_ID: ThemeId = "obsidian";

export const THEMES: ReadonlyArray<ThemeDefinition> = [
  {
    id: "obsidian",
    name: "Obsidian",
    description: "Neutral carbon dark",
    appearance: "dark",
    swatch: {
      chrome: "#0e0e10",
      canvas: "#141416",
      canvasEdge: "rgb(255 255 255 / 8.5%)",
      panel: "#1c1c1f",
      fg: "#ebebee",
      fgMuted: "#98989d",
      primary: "#3f6ef0",
      line: "#26262a",
    },
    ditherPalette: ["--color-canvas", "#1b1b1e", "#27282e", "#383a44"],
  },
  {
    id: "midnight",
    name: "Midnight",
    description: "Deep cool slate",
    appearance: "dark",
    swatch: {
      chrome: "#090c14",
      canvas: "#101622",
      canvasEdge: "rgb(255 255 255 / 10%)",
      panel: "#151d2c",
      fg: "#e8edf5",
      fgMuted: "#8d9bb2",
      primary: "#4c8bf5",
      line: "#1d2739",
    },
    ditherPalette: ["--color-canvas", "#172133", "#21304a", "#304569"],
  },
  {
    id: "nord",
    name: "Nord",
    description: "Arctic polar frost",
    appearance: "dark",
    swatch: {
      chrome: "#22262f",
      canvas: "#2e3440",
      canvasEdge: "rgb(255 255 255 / 10%)",
      panel: "#353c4a",
      fg: "#eceff4",
      fgMuted: "#9aa5b8",
      primary: "#88c0d0",
      line: "#3e4656",
    },
    ditherPalette: ["--color-canvas", "#374050", "#435066", "#566982"],
  },
  {
    id: "espresso",
    name: "Espresso",
    description: "Warm charcoal & amber",
    appearance: "dark",
    swatch: {
      chrome: "#100d0b",
      canvas: "#181512",
      canvasEdge: "rgb(255 255 255 / 10%)",
      panel: "#1f1b17",
      fg: "#eee9e2",
      fgMuted: "#9d9489",
      primary: "#d97757",
      line: "#2a241f",
    },
    ditherPalette: ["--color-canvas", "#231e19", "#332b23", "#4a3c30"],
  },
  {
    id: "daylight",
    name: "Daylight",
    description: "Crisp neutral light",
    appearance: "light",
    swatch: {
      chrome: "#e9e9ed",
      canvas: "#ffffff",
      canvasEdge: "rgb(15 23 42 / 15%)",
      panel: "#f7f7f9",
      fg: "#141416",
      fgMuted: "#65656d",
      primary: "#2563eb",
      line: "#e5e5ea",
    },
    ditherPalette: ["--color-canvas", "#f1f2f5", "#e1e3ea", "#cdd1dc"],
  },
  {
    id: "paper",
    name: "Paper",
    description: "Warm editorial cream",
    appearance: "light",
    swatch: {
      chrome: "#ebe6dd",
      canvas: "#f8f5ef",
      canvasEdge: "rgb(42 33 22 / 16%)",
      panel: "#fdfbf7",
      fg: "#1f1b16",
      fgMuted: "#6f665b",
      primary: "#c25934",
      line: "#e4ddd2",
    },
    ditherPalette: ["--color-canvas", "#ede7dc", "#dfd6c7", "#cdc0ac"],
  },
];

export const getTheme = (id: ThemeId): ThemeDefinition =>
  THEMES.find((theme) => theme.id === id) ?? THEMES[0]!;

export const applyTheme = (id: ThemeId): void => {
  if (typeof document === "undefined") return;
  const theme = getTheme(id);
  const root = document.documentElement;
  root.dataset["theme"] = theme.id;
  root.dataset["appearance"] = theme.appearance;
};
