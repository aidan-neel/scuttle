import { describe, expect, test } from "bun:test";
import { formatShortcut, shortcutKeys } from "../../src/lib/shortcutLabels.ts";

describe("formatShortcut", () => {
  test("uses macOS symbols with no separator on macOS", () => {
    expect(formatShortcut(true, ["mod"], "K")).toBe("⌘K");
    expect(formatShortcut(true, ["mod"], "/")).toBe("⌘/");
    expect(formatShortcut(true, ["alt"], "Enter")).toBe("⌥Enter");
    expect(formatShortcut(true, ["shift"], "Enter")).toBe("⇧Enter");
    expect(formatShortcut(true, ["ctrl"], "Tab")).toBe("⌃Tab");
  });

  test("spells out Ctrl, Alt, and Shift joined by plus on Windows and Linux", () => {
    expect(formatShortcut(false, ["mod"], "K")).toBe("Ctrl+K");
    expect(formatShortcut(false, ["mod"], "/")).toBe("Ctrl+/");
    expect(formatShortcut(false, ["alt"], "Enter")).toBe("Alt+Enter");
    expect(formatShortcut(false, ["shift"], "Enter")).toBe("Shift+Enter");
  });
});

describe("shortcutKeys", () => {
  test("never shows Alt, Ctrl, or Shift on macOS", () => {
    const macKeys = [
      shortcutKeys(true, ["mod", "shift"], "N"),
      shortcutKeys(true, ["ctrl", "shift"], "Tab"),
      shortcutKeys(true, ["alt"], "[", "]"),
      shortcutKeys(true, ["alt"], "W"),
      shortcutKeys(true, ["alt"], "Enter"),
    ];
    expect(macKeys).toEqual([
      ["⌘", "⇧", "N"],
      ["⌃", "⇧", "Tab"],
      ["⌥", "[", "]"],
      ["⌥", "W"],
      ["⌥", "Enter"],
    ]);
    expect(macKeys.flat().some((key) => ["Alt", "Ctrl", "Shift"].includes(key))).toBe(false);
  });

  test("keeps named modifier keys on Windows and Linux", () => {
    expect(shortcutKeys(false, ["mod", "shift"], "N")).toEqual(["Ctrl", "Shift", "N"]);
    expect(shortcutKeys(false, ["alt"], "[", "]")).toEqual(["Alt", "[", "]"]);
    expect(shortcutKeys(false, [], "Enter")).toEqual(["Enter"]);
  });
});
