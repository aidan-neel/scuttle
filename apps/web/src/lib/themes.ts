import * as Schema from "effect/Schema";
import type { DitherPalette } from "@/lib/dither";
import { type DisplayFontId, ensureFontLoaded } from "@/lib/fonts.ts";

export const ThemeId = Schema.Literals([
  "obsidian",
  "obsidian-paper",
  "midnight",
  "nord",
  "espresso",
  "charcoal",
  "github-dark",
  "one-dark",
  "daylight",
  "paper",
]);
export type ThemeId = typeof ThemeId.Type;

export type ThemeAppearance = "dark" | "light";

interface ThemeSwatch {
  readonly chrome: string;
  readonly canvas: string;
  readonly canvasEdge: string;
  readonly panel: string;
  readonly fg: string;
  readonly fgMuted: string;
  readonly primary: string;
  readonly line: string;
}

export type ResponseFontId = Exclude<DisplayFontId, "same">;

export interface ThemeDefinition {
  readonly id: ThemeId;
  readonly name: string;
  readonly description: string;
  readonly appearance: ThemeAppearance;
  readonly responseFont: ResponseFontId | null;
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
    responseFont: null,
    swatch: {
      chrome: "#0f0f0f",
      canvas: "#181818",
      canvasEdge: "rgb(255 255 255 / 8.5%)",
      panel: "#202020",
      fg: "#ebebeb",
      fgMuted: "#a3a3a3",
      primary: "#3f6ef0",
      line: "#2b2b2b",
    },
    ditherPalette: ["--color-canvas", "#212121", "#2e2e2e", "#404040"],
  },
  {
    id: "obsidian-paper",
    name: "Obsidian Paper",
    description: "Subtle warm paper dark",
    appearance: "dark",
    responseFont: "hedvig-letters-serif",
    swatch: {
      chrome: "#0e0e0d",
      canvas: "#161615",
      canvasEdge: "rgb(250 249 245 / 8.5%)",
      panel: "#1e1e1c",
      fg: "#edece8",
      fgMuted: "#a2a19b",
      primary: "#3f6ef0",
      line: "#272725",
    },
    ditherPalette: ["--color-canvas", "#1c1c1a", "#282826", "#3a3a36"],
  },
  {
    id: "midnight",
    name: "Midnight",
    description: "Deep cool slate",
    appearance: "dark",
    responseFont: null,
    swatch: {
      chrome: "#090c14",
      canvas: "#101622",
      canvasEdge: "rgb(255 255 255 / 10%)",
      panel: "#151d2c",
      fg: "#e8edf5",
      fgMuted: "#9eacc4",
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
    responseFont: null,
    swatch: {
      chrome: "#22262f",
      canvas: "#2e3440",
      canvasEdge: "rgb(255 255 255 / 10%)",
      panel: "#353c4a",
      fg: "#eceff4",
      fgMuted: "#bcc7d8",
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
    responseFont: null,
    swatch: {
      chrome: "#100d0b",
      canvas: "#181512",
      canvasEdge: "rgb(255 255 255 / 10%)",
      panel: "#1f1b17",
      fg: "#eee9e2",
      fgMuted: "#b1a89c",
      primary: "#d97757",
      line: "#2a241f",
    },
    ditherPalette: ["--color-canvas", "#231e19", "#332b23", "#4a3c30"],
  },
  {
    id: "charcoal",
    name: "Charcoal",
    description: "Flat soft charcoal",
    appearance: "dark",
    responseFont: null,
    swatch: {
      chrome: "#1c1c1c",
      canvas: "#161616",
      canvasEdge: "transparent",
      panel: "#1e1e1e",
      fg: "#e3e3e1",
      fgMuted: "#a0a09e",
      primary: "#2383e2",
      line: "#262626",
    },
    ditherPalette: ["--color-canvas", "#1f1f1f", "#2b2b2b", "#3c3c3c"],
  },
  {
    id: "github-dark",
    name: "GitHub Dark",
    description: "Cool blue-black",
    appearance: "dark",
    responseFont: null,
    swatch: {
      chrome: "#010409",
      canvas: "#0d1117",
      canvasEdge: "#3d444d",
      panel: "#151b23",
      fg: "#f0f6fc",
      fgMuted: "#9198a1",
      primary: "#1f6feb",
      line: "#21262d",
    },
    ditherPalette: ["--color-canvas", "#151b23", "#212830", "#313945"],
  },
  {
    id: "one-dark",
    name: "One Dark",
    description: "Muted slate & pastels",
    appearance: "dark",
    responseFont: null,
    swatch: {
      chrome: "#1e2227",
      canvas: "#282c34",
      canvasEdge: "#181a1f",
      panel: "#2c313a",
      fg: "#dcdfe4",
      fgMuted: "#abb2bf",
      primary: "#4d78cc",
      line: "#181a1f",
    },
    ditherPalette: ["--color-canvas", "#2f343d", "#3a3f4b", "#4b5263"],
  },
  {
    id: "daylight",
    name: "Daylight",
    description: "Crisp neutral light",
    appearance: "light",
    responseFont: null,
    swatch: {
      chrome: "#e9e9ed",
      canvas: "#ffffff",
      canvasEdge: "rgb(15 23 42 / 15%)",
      panel: "#f7f7f9",
      fg: "#141416",
      fgMuted: "#525159",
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
    responseFont: null,
    swatch: {
      chrome: "#ebe6dd",
      canvas: "#f8f5ef",
      canvasEdge: "rgb(42 33 22 / 16%)",
      panel: "#fdfbf7",
      fg: "#1f1b16",
      fgMuted: "#595046",
      primary: "#c25934",
      line: "#e4ddd2",
    },
    ditherPalette: ["--color-canvas", "#ede7dc", "#dfd6c7", "#cdc0ac"],
  },
];

export const getTheme = (id: ThemeId): ThemeDefinition =>
  THEMES.find((theme) => theme.id === id) ?? THEMES[0]!;

export const applyTheme = (
  id: ThemeId,
  loadFont: (font: ResponseFontId) => void = ensureFontLoaded,
): void => {
  if (typeof document === "undefined") return;
  const theme = getTheme(id);
  const root = document.documentElement;
  root.dataset["theme"] = theme.id;
  root.dataset["appearance"] = theme.appearance;
  if (theme.responseFont !== null) loadFont(theme.responseFont);
};
