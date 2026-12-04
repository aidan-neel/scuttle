import { describe, expect, test } from "bun:test";
import { resolveGlobalShortcut } from "@/lib/globalShortcuts.ts";
import { shortcutTabIndex } from "@/lib/workspaceTabs.ts";

const macDesktop = { isMac: true, isDesktop: true, isEditableTarget: false };
const windowsDesktop = { isMac: false, isDesktop: true, isEditableTarget: false };

const selectedTab = (
  digit: number,
  tabCount: number,
  options: typeof macDesktop = macDesktop,
): number | null => {
  const action = resolveGlobalShortcut(
    {
      key: String(digit),
      metaKey: options.isMac,
      ctrlKey: !options.isMac,
      altKey: false,
      shiftKey: false,
    },
    options,
  );
  if (action?.kind !== "select-tab") throw new Error(`Mod+${digit} did not resolve to select-tab`);

  return shortcutTabIndex(action.index, tabCount);
};

const digits = [1, 2, 3, 4, 5, 6, 7, 8];

describe("tab number shortcuts", () => {
  test("Cmd+1 to Cmd+8 select their tab and skip tabs that are not open, with 3 tabs", () => {
    expect(digits.map((digit) => selectedTab(digit, 3))).toEqual([
      0,
      1,
      2,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  test.each([9, 16])("Cmd+1 to Cmd+8 select tabs 1 to 8 with %i tabs", (tabCount) => {
    expect(digits.map((digit) => selectedTab(digit, tabCount))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test.each([
    [1, 0],
    [3, 2],
    [9, 8],
    [16, 15],
  ])("Cmd+9 selects the last tab with %i tabs", (tabCount, lastIndex) => {
    expect(selectedTab(9, tabCount)).toBe(lastIndex);
  });

  test("Ctrl+9 selects the last tab on Windows and Linux desktop", () => {
    expect(selectedTab(9, 16, windowsDesktop)).toBe(15);
  });

  test("selects nothing when no tabs are open", () => {
    expect(selectedTab(1, 0)).toBeNull();
    expect(selectedTab(9, 0)).toBeNull();
  });
});
