import * as Schema from "effect/Schema";

export const SansFontId = Schema.Literals([
  "inter",
  "geist",
  "geist-mono",
  "dm-sans",
  "hedvig-letters-sans",
  "opening-hours-sans",
]);
export type SansFontId = typeof SansFontId.Type;

export const DisplayFontId = Schema.Literals([
  "same",
  "hedvig-letters-serif",
  "lora",
  "inter",
  "geist",
  "geist-mono",
  "dm-sans",
  "hedvig-letters-sans",
  "opening-hours-sans",
]);
export type DisplayFontId = typeof DisplayFontId.Type;

export const MonoFontId = Schema.Literals([
  "geist-mono",
  "roboto-mono",
  "jetbrains-mono",
  "fira-code",
  "ibm-plex-mono",
  "source-code-pro",
  "commit-mono",
  "space-mono",
  "inconsolata",
  "martian-mono",
  "azeret-mono",
  "iosevka",
]);
export type MonoFontId = typeof MonoFontId.Type;

export const DEFAULT_SANS_FONT: SansFontId = "inter";
export const DEFAULT_DISPLAY_FONT: DisplayFontId = "same";
export const DEFAULT_MONO_FONT: MonoFontId = "geist-mono";

export interface FontOption<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly stack: string;
  readonly category: "sans" | "serif" | "mono" | "inherit";
}

export const SANS_FONTS: ReadonlyArray<FontOption<SansFontId>> = [
  {
    id: "inter",
    label: "Inter",
    stack: '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
    category: "sans",
  },
  {
    id: "geist",
    label: "Geist",
    stack: '"Geist Sans", ui-sans-serif, system-ui, sans-serif',
    category: "sans",
  },
  {
    id: "geist-mono",
    label: "Geist Mono",
    stack: '"Geist Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "dm-sans",
    label: "DM Sans",
    stack: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
    category: "sans",
  },
  {
    id: "hedvig-letters-sans",
    label: "Hedvig Letters Sans",
    stack: '"Hedvig Letters Sans", ui-sans-serif, system-ui, sans-serif',
    category: "sans",
  },
  {
    id: "opening-hours-sans",
    label: "Opening Hours Sans",
    stack: '"Opening Hours Sans", ui-sans-serif, system-ui, sans-serif',
    category: "sans",
  },
];

export const DISPLAY_FONTS: ReadonlyArray<FontOption<DisplayFontId>> = [
  {
    id: "same",
    label: "Same as UI font",
    stack: "var(--font-sans)",
    category: "inherit",
  },
  {
    id: "hedvig-letters-serif",
    label: "Hedvig Letters Serif",
    stack: '"Hedvig Letters Serif", ui-serif, Georgia, serif',
    category: "serif",
  },
  {
    id: "lora",
    label: "Lora",
    stack: '"Lora", ui-serif, Georgia, serif',
    category: "serif",
  },
  ...SANS_FONTS,
];

export const MONO_FONTS: ReadonlyArray<FontOption<MonoFontId>> = [
  {
    id: "geist-mono",
    label: "Geist Mono",
    stack: '"Geist Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "roboto-mono",
    label: "Roboto Mono",
    stack: '"Roboto Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    stack: '"JetBrains Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "fira-code",
    label: "Fira Code",
    stack: '"Fira Code", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "ibm-plex-mono",
    label: "IBM Plex Mono",
    stack: '"IBM Plex Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "source-code-pro",
    label: "Source Code Pro",
    stack: '"Source Code Pro", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "commit-mono",
    label: "Commit Mono",
    stack: '"Commit Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "space-mono",
    label: "Space Mono",
    stack: '"Space Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "inconsolata",
    label: "Inconsolata",
    stack: '"Inconsolata", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "martian-mono",
    label: "Martian Mono",
    stack: '"Martian Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "azeret-mono",
    label: "Azeret Mono",
    stack: '"Azeret Mono", ui-monospace, monospace',
    category: "mono",
  },
  {
    id: "iosevka",
    label: "Iosevka",
    stack: '"Iosevka", ui-monospace, monospace',
    category: "mono",
  },
];

type LoadableFontId = Exclude<SansFontId | DisplayFontId | MonoFontId, "same" | "inter">;

const FONT_LOADERS: Record<LoadableFontId, () => Promise<unknown>> = {
  geist: () =>
    Promise.all([
      import("@fontsource/geist-sans/latin-400.css"),
      import("@fontsource/geist-sans/latin-500.css"),
      import("@fontsource/geist-sans/latin-600.css"),
      import("@fontsource/geist-sans/latin-700.css"),
    ]),
  "geist-mono": () =>
    Promise.all([
      import("@fontsource/geist-mono/latin-400.css"),
      import("@fontsource/geist-mono/latin-500.css"),
      import("@fontsource/geist-mono/latin-600.css"),
    ]),
  "dm-sans": () =>
    Promise.all([
      import("@fontsource/dm-sans/latin-400.css"),
      import("@fontsource/dm-sans/latin-500.css"),
      import("@fontsource/dm-sans/latin-600.css"),
      import("@fontsource/dm-sans/latin-700.css"),
    ]),
  "hedvig-letters-sans": () => import("@fontsource/hedvig-letters-sans/latin-400.css"),
  "opening-hours-sans": () => import("@/assets/fonts/opening-hours-sans.css"),
  "hedvig-letters-serif": () => import("@fontsource/hedvig-letters-serif/latin-400.css"),
  lora: () =>
    Promise.all([
      import("@fontsource/lora/latin-400.css"),
      import("@fontsource/lora/latin-500.css"),
      import("@fontsource/lora/latin-600.css"),
      import("@fontsource/lora/latin-700.css"),
    ]),
  "roboto-mono": () =>
    Promise.all([
      import("@fontsource/roboto-mono/latin-400.css"),
      import("@fontsource/roboto-mono/latin-500.css"),
      import("@fontsource/roboto-mono/latin-600.css"),
    ]),
  "jetbrains-mono": () =>
    Promise.all([
      import("@fontsource/jetbrains-mono/latin-400.css"),
      import("@fontsource/jetbrains-mono/latin-500.css"),
      import("@fontsource/jetbrains-mono/latin-600.css"),
    ]),
  "fira-code": () =>
    Promise.all([
      import("@fontsource/fira-code/latin-400.css"),
      import("@fontsource/fira-code/latin-500.css"),
      import("@fontsource/fira-code/latin-600.css"),
    ]),
  "ibm-plex-mono": () =>
    Promise.all([
      import("@fontsource/ibm-plex-mono/latin-400.css"),
      import("@fontsource/ibm-plex-mono/latin-500.css"),
      import("@fontsource/ibm-plex-mono/latin-600.css"),
    ]),
  "source-code-pro": () =>
    Promise.all([
      import("@fontsource/source-code-pro/latin-400.css"),
      import("@fontsource/source-code-pro/latin-500.css"),
      import("@fontsource/source-code-pro/latin-600.css"),
    ]),
  "commit-mono": () =>
    Promise.all([
      import("@fontsource/commit-mono/latin-400.css"),
      import("@fontsource/commit-mono/latin-500.css"),
      import("@fontsource/commit-mono/latin-600.css"),
    ]),
  "space-mono": () =>
    Promise.all([
      import("@fontsource/space-mono/latin-400.css"),
      import("@fontsource/space-mono/latin-700.css"),
    ]),
  inconsolata: () =>
    Promise.all([
      import("@fontsource/inconsolata/latin-400.css"),
      import("@fontsource/inconsolata/latin-500.css"),
      import("@fontsource/inconsolata/latin-600.css"),
    ]),
  "martian-mono": () =>
    Promise.all([
      import("@fontsource/martian-mono/latin-400.css"),
      import("@fontsource/martian-mono/latin-500.css"),
      import("@fontsource/martian-mono/latin-600.css"),
    ]),
  "azeret-mono": () =>
    Promise.all([
      import("@fontsource/azeret-mono/latin-400.css"),
      import("@fontsource/azeret-mono/latin-500.css"),
      import("@fontsource/azeret-mono/latin-600.css"),
    ]),
  iosevka: () =>
    Promise.all([
      import("@fontsource/iosevka/latin-400.css"),
      import("@fontsource/iosevka/latin-500.css"),
      import("@fontsource/iosevka/latin-600.css"),
    ]),
};

const loadedFonts = new Set<string>();

export const ensureFontLoaded = (id: SansFontId | DisplayFontId | MonoFontId): void => {
  if (id === "same" || id === "inter" || loadedFonts.has(id)) return;
  loadedFonts.add(id);
  const loader = FONT_LOADERS[id];
  if (loader !== undefined) {
    void loader().catch(() => {
      loadedFonts.delete(id);
    });
  }
};

export const preloadAllFonts = (): void => {
  for (const id of Object.keys(FONT_LOADERS) as Array<LoadableFontId>) {
    ensureFontLoaded(id);
  }
};

const stackOf = <Id extends string>(list: ReadonlyArray<FontOption<Id>>, id: Id): string =>
  (list.find((entry) => entry.id === id) ?? list[0]!).stack;

export const applyFonts = (fonts: {
  readonly sansFont: SansFontId;
  readonly displayFont: DisplayFontId;
  readonly monoFont: MonoFontId;
}): void => {
  if (typeof document === "undefined") return;
  ensureFontLoaded(fonts.sansFont);
  ensureFontLoaded(fonts.displayFont);
  ensureFontLoaded(fonts.monoFont);

  const root = document.documentElement;
  const sansStack = stackOf(SANS_FONTS, fonts.sansFont);
  const displayStack =
    fonts.displayFont === "same" ? sansStack : stackOf(DISPLAY_FONTS, fonts.displayFont);
  const monoStack = stackOf(MONO_FONTS, fonts.monoFont);

  root.style.setProperty("--font-sans", sansStack);
  root.style.setProperty("--font-display", displayStack);
  root.style.setProperty("--font-mono", monoStack);
};
