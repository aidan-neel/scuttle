import { describe, expect, it } from "bun:test";
import type { ApplicationMenuItemConfig } from "electrobun/bun";
import { buildMacApplicationMenu, installApplicationMenu } from "../src/bun/applicationMenu.ts";

type MenuItem = Exclude<ApplicationMenuItemConfig, { type: "divider" | "separator" }>;

const isMenuItem = (item: ApplicationMenuItemConfig): item is MenuItem =>
  item.type !== "divider" && item.type !== "separator";

const findMenu = (menu: ApplicationMenuItemConfig[], label: string): MenuItem[] => {
  const top = menu.filter(isMenuItem).find((item) => item.label === label);
  if (top?.submenu === undefined) {
    throw new Error(`Missing menu ${label}`);
  }
  return top.submenu.filter(isMenuItem);
};

const roleOf = (item: MenuItem): string | undefined => ("role" in item ? item.role : undefined);

const findRole = (items: MenuItem[], role: string): MenuItem => {
  const item = items.find((candidate) => roleOf(candidate) === role);
  if (item === undefined) {
    throw new Error(`Missing role ${role}`);
  }
  return item;
};

describe("buildMacApplicationMenu", () => {
  it("labels the app menu with the display name rather than the bundle name", () => {
    const menu = buildMacApplicationMenu("Scuttle Dev");
    const appMenu = findMenu(menu, "Scuttle Dev");

    expect(menu.filter(isMenuItem).map((item) => item.label)).toEqual([
      "Scuttle Dev",
      "Edit",
      "Window",
    ]);
    expect(findRole(appMenu, "about").label).toBe("About Scuttle Dev");
    expect(findRole(appMenu, "hide").label).toBe("Hide Scuttle Dev");
    expect(appMenu.map(roleOf)).toEqual(["about", "hide", "hideOthers", "showAll", "quit"]);
  });

  it("wires Quit to the native quit role with Cmd+Q", () => {
    const quit = findRole(findMenu(buildMacApplicationMenu("Scuttle"), "Scuttle"), "quit");

    expect(quit.label).toBe("Quit Scuttle");
    expect(quit.accelerator).toBe("CommandOrControl+Q");
    expect("action" in quit).toBe(false);
  });

  it("provides the standard Edit roles with their shortcuts", () => {
    const edit = findMenu(buildMacApplicationMenu("Scuttle"), "Edit");

    expect(edit.map((item) => [roleOf(item), item.accelerator])).toEqual([
      ["undo", "CommandOrControl+Z"],
      ["redo", "CommandOrControl+Shift+Z"],
      ["cut", "CommandOrControl+X"],
      ["copy", "CommandOrControl+C"],
      ["paste", "CommandOrControl+V"],
      ["selectAll", "CommandOrControl+A"],
    ]);
  });

  it("provides the standard Window roles", () => {
    const window = findMenu(buildMacApplicationMenu("Scuttle"), "Window");

    expect(window.map(roleOf)).toEqual(["minimize", "zoom", "close", "bringAllToFront"]);
    expect(findRole(window, "minimize").accelerator).toBe("CommandOrControl+M");
    expect(findRole(window, "close").accelerator).toBe("CommandOrControl+W");
  });
});

describe("installApplicationMenu", () => {
  it("sets the menu on macOS", () => {
    const calls: ApplicationMenuItemConfig[][] = [];
    const installed = installApplicationMenu({
      platform: "darwin",
      appName: "Scuttle Canary",
      setApplicationMenu: (menu) => calls.push(menu),
    });

    expect(installed).toBe(true);
    expect(calls).toEqual([buildMacApplicationMenu("Scuttle Canary")]);
  });

  it("leaves Windows and Linux without a native menu bar", () => {
    for (const platform of ["win32", "linux"] as const) {
      const calls: ApplicationMenuItemConfig[][] = [];
      const installed = installApplicationMenu({
        platform,
        appName: "Scuttle",
        setApplicationMenu: (menu) => calls.push(menu),
      });

      expect(installed).toBe(false);
      expect(calls).toEqual([]);
    }
  });
});
