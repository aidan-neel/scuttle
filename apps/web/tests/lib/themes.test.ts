import { beforeEach, describe, expect, test } from "bun:test";
import { readPreferences, writePreference } from "../../src/components/settings/preferences.ts";
import {
  parseSectionId,
  SECTION_IDS,
  SETTINGS_GROUPS,
} from "../../src/components/settings/sections.ts";
import { DEFAULT_THEME_ID, getTheme, THEMES } from "../../src/lib/themes.ts";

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

  test("removes standalone models section from settings navigation", () => {
    expect((SECTION_IDS as ReadonlyArray<string>).includes("models")).toBe(false);
    expect(parseSectionId("models")).toBeUndefined();
    expect(parseSectionId("providers")).toBe("providers");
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
