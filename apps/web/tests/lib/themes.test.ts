import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readPreferences, writePreference } from "../../src/components/settings/preferences.ts";
import {
  parseSectionId,
  SECTION_IDS,
  SETTINGS_GROUPS,
} from "../../src/components/settings/sections.ts";
import {
  applyTheme,
  DEFAULT_THEME_ID,
  getTheme,
  type ResponseFontId,
  THEMES,
} from "../../src/lib/themes.ts";

const PREFERENCES_KEY = "scuttle.preferences.v1";

class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.store.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

describe("themes and settings sections", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: new MemoryStorage(),
      configurable: true,
      writable: true,
    });
    if (typeof globalThis.window === "undefined") {
      Object.defineProperty(globalThis, "window", {
        value: {
          dispatchEvent: () => true,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        },
        configurable: true,
        writable: true,
      });
    }
  });

  test("defaults to obsidian and persists theme preference changes", () => {
    expect(readPreferences().theme).toBe(DEFAULT_THEME_ID);
    expect(THEMES.length).toBeGreaterThanOrEqual(4);

    writePreference("theme", "paper");
    expect(readPreferences().theme).toBe("paper");
    expect(getTheme("paper").appearance).toBe("light");

    writePreference("theme", "nord");
    expect(readPreferences().theme).toBe("nord");
    expect(getTheme("nord").appearance).toBe("dark");
  });

  test("lists Obsidian Paper as a dark theme right after Obsidian", () => {
    expect(THEMES.map((theme) => theme.id).slice(0, 2)).toEqual(["obsidian", "obsidian-paper"]);
    const theme = getTheme("obsidian-paper");
    expect(theme.name).toBe("Obsidian Paper");
    expect(theme.description).toBe("Subtle warm paper dark");
    expect(theme.appearance).toBe("dark");
  });

  test("keeps the light Paper theme when Obsidian Paper is added", () => {
    const paper = getTheme("paper");
    expect(paper.name).toBe("Paper");
    expect(paper.description).toBe("Warm editorial cream");
    expect(paper.appearance).toBe("light");
    expect(paper.responseFont).toBeNull();
  });

  test("restores a stored Obsidian Paper theme with the other stored preferences", () => {
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({ theme: "obsidian-paper", enterBehavior: "mod-enter" }),
    );
    const preferences = readPreferences();
    expect(preferences.theme).toBe("obsidian-paper");
    expect(preferences.enterBehavior).toBe("mod-enter");
  });

  test("sets a serif response font only for Obsidian Paper", () => {
    const withResponseFont = THEMES.filter((theme) => theme.responseFont !== null);
    expect(withResponseFont.map((theme) => [theme.id, theme.responseFont])).toEqual([
      ["obsidian-paper", "hedvig-letters-serif"],
    ]);
  });

  describe("applying a theme to the document", () => {
    const root: { dataset: Record<string, string> } = { dataset: {} };
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

    beforeEach(() => {
      root.dataset = {};
      Object.defineProperty(globalThis, "document", {
        value: { documentElement: root },
        configurable: true,
        writable: true,
      });
    });

    afterEach(() => {
      if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
      else Reflect.deleteProperty(globalThis, "document");
    });

    test("loads Hedvig Letters Serif when Obsidian Paper is applied", () => {
      const loaded: Array<ResponseFontId> = [];
      applyTheme("obsidian-paper", (font) => loaded.push(font));
      expect(root.dataset).toEqual({ theme: "obsidian-paper", appearance: "dark" });
      expect(loaded).toEqual(["hedvig-letters-serif"]);
    });

    test("loads no response font when a sans theme is applied", () => {
      const loaded: Array<ResponseFontId> = [];
      for (const theme of THEMES.filter((entry) => entry.id !== "obsidian-paper")) {
        applyTheme(theme.id, (font) => loaded.push(font));
        expect(root.dataset["theme"]).toBe(theme.id);
      }
      expect(loaded).toEqual([]);
    });
  });

  test("removes standalone models section from settings navigation", () => {
    expect((SECTION_IDS as ReadonlyArray<string>).includes("models")).toBe(false);
    expect(parseSectionId("models")).toBeUndefined();
    expect(parseSectionId("providers")).toBe("providers");
  });

  test("routes Context & Memory as its own settings section", () => {
    expect((SECTION_IDS as ReadonlyArray<string>).includes("context")).toBe(true);
    expect(parseSectionId("context")).toBe("context");
  });

  test("assigns a distinct icon to every settings section", () => {
    const sections = SETTINGS_GROUPS.flatMap((group) => group.sections);
    const uniqueIcons = new Set(sections.map((section) => section.icon));
    expect(uniqueIcons.size).toBe(sections.length);
  });

  test("defines an appearance-matched dither palette anchored to --color-canvas for every theme", () => {
    const luma = (hex: string): number => {
      const r = Number.parseInt(hex.slice(1, 3), 16);
      const g = Number.parseInt(hex.slice(3, 5), 16);
      const b = Number.parseInt(hex.slice(5, 7), 16);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    for (const theme of THEMES) {
      expect(theme.ditherPalette[0]).toBe("--color-canvas");
      expect(theme.ditherPalette.length).toBeGreaterThanOrEqual(4);
      const stops = theme.ditherPalette.slice(1);
      for (let i = 1; i < stops.length; i += 1) {
        const prev = luma(stops[i - 1]!);
        const next = luma(stops[i]!);
        if (theme.appearance === "dark") {
          expect(next).toBeGreaterThan(prev);
        } else {
          expect(next).toBeLessThan(prev);
        }
      }
    }
  });
});
