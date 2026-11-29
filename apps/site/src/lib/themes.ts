export const THEME_IDS = ["obsidian", "midnight", "nord", "espresso", "daylight", "paper"] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export type ThemeAppearance = "dark" | "light";

export type HorizonPalette = readonly [string, string, string, string];

export interface ThemeDefinition {
  readonly id: ThemeId;
  readonly name: string;
  readonly description: string;
  readonly appearance: ThemeAppearance;
  readonly swatch: { readonly canvas: string; readonly panel: string; readonly primary: string };
  readonly horizon: HorizonPalette;
  readonly themeColor: string;
}

export const DEFAULT_THEME_ID: ThemeId = "obsidian";

export const THEMES: readonly ThemeDefinition[] = [
  {
    id: "obsidian",
    name: "Obsidian",
    description: "Neutral carbon dark",
    appearance: "dark",
    swatch: { canvas: "#141416", panel: "#1c1c1f", primary: "#3b6cf2" },
    horizon: ["#141416", "#1b1e2c", "#25305c", "#3656c4"],
    themeColor: "#0e0e10",
  },
  {
    id: "midnight",
    name: "Midnight",
    description: "Deep cool slate",
    appearance: "dark",
    swatch: { canvas: "#101622", panel: "#151d2c", primary: "#4c8bf5" },
    horizon: ["#101622", "#16213a", "#223a6e", "#3f6fd0"],
    themeColor: "#090c14",
  },
  {
    id: "nord",
    name: "Nord",
    description: "Arctic polar frost",
    appearance: "dark",
    swatch: { canvas: "#2e3440", panel: "#353c4a", primary: "#88c0d0" },
    horizon: ["#2e3440", "#363f4f", "#43586c", "#6c9db0"],
    themeColor: "#22262f",
  },
  {
    id: "espresso",
    name: "Espresso",
    description: "Warm charcoal and amber",
    appearance: "dark",
    swatch: { canvas: "#181512", panel: "#1f1b17", primary: "#d97757" },
    horizon: ["#181512", "#261d17", "#46291e", "#9c4f35"],
    themeColor: "#100d0b",
  },
  {
    id: "daylight",
    name: "Daylight",
    description: "Crisp neutral light",
    appearance: "light",
    swatch: { canvas: "#ffffff", panel: "#f7f7f9", primary: "#2563eb" },
    horizon: ["#ffffff", "#edf1fb", "#d3def8", "#97b4f2"],
    themeColor: "#e9e9ed",
  },
  {
    id: "paper",
    name: "Paper",
    description: "Warm editorial cream",
    appearance: "light",
    swatch: { canvas: "#f8f5ef", panel: "#fdfbf7", primary: "#c25934" },
    horizon: ["#f8f5ef", "#f0e7da", "#e4cdb8", "#d19a7c"],
    themeColor: "#ebe6dd",
  },
];

export const isThemeId = (value: string): value is ThemeId => THEME_IDS.some((id) => id === value);

export const getTheme = (id: ThemeId): ThemeDefinition => {
  const theme = THEMES.find((candidate) => candidate.id === id);
  if (!theme) {
    throw new Error(`Unknown theme "${id}". Add it to THEMES in apps/site/src/lib/themes.ts.`);
  }
  return theme;
};

export interface ThemeTarget {
  readonly dataset: DOMStringMap;
  readonly style: { colorScheme: string };
}

export const applyTheme = (root: ThemeTarget, id: ThemeId): void => {
  const theme = getTheme(id);
  root.dataset["theme"] = theme.id;
  root.dataset["appearance"] = theme.appearance;
  root.style.colorScheme = theme.appearance;
};
