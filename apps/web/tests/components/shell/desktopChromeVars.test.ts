import { describe, expect, it } from "bun:test";
import {
  desktopChromeVars,
  resolveDesktopChromeFlags,
} from "../../../src/components/shell/desktopChromeVars.ts";

const varsFor = (...args: Parameters<typeof resolveDesktopChromeFlags>) =>
  desktopChromeVars(resolveDesktopChromeFlags(...args));

describe("desktopChromeVars", () => {
  it("insets the left edge past the traffic-light hit areas on macOS desktop", () => {
    const vars = varsFor("darwin", true);

    expect(vars["--desktop-mac-left-inset"]).toBe("80px");
    expect(vars["--desktop-mac-top-inset"]).toBe("32px");
    expect(vars["--desktop-controls-inset"]).toBe("0px");
  });

  it("adds no left inset in a plain browser without a desktop bridge", () => {
    const vars = varsFor(null, false);

    expect(vars["--desktop-mac-left-inset"]).toBe("0px");
    expect(vars["--desktop-controls-inset"]).toBe("0px");
  });

  it.each(["win32", "linux"] as const)(
    "reserves right-side window controls but no left inset on %s",
    (platform) => {
      const vars = varsFor(platform, true);

      expect(vars["--desktop-mac-left-inset"]).toBe("0px");
      expect(vars["--desktop-controls-inset"]).toBe("9.125rem");
    },
  );
});

const source = (path: string) =>
  Bun.file(new URL(`../../../src/components/${path}`, import.meta.url)).text();

describe("narrow headers", () => {
  it("pad the AppShell narrow header past the macOS traffic lights", async () => {
    const appShell = await source("shell/AppShell.tsx");
    const header = appShell.slice(appShell.indexOf("onDoubleClick={handleDesktopDragDoubleClick}"));

    expect(header).toMatch(
      /className="[^"]*pl-\[calc\(0\.5rem\+var\(--desktop-mac-left-inset\)\)\][^"]*md:hidden"/,
    );
  });

  it("center the AppShell narrow header on the macOS traffic lights", async () => {
    const appShell = await source("shell/AppShell.tsx");
    const header = appShell.slice(appShell.indexOf("onDoubleClick={handleDesktopDragDoubleClick}"));

    expect(header).toMatch(
      /className="desktop-drag relative z-10 flex h-\[max\(2\.75rem,calc\(var\(--desktop-mac-top-inset\)\+1\.5rem\)\)\] [^"]*md:hidden"/,
    );
  });

  it("shifts the Settings back button past the macOS traffic lights", async () => {
    const settingsNav = await source("settings/SettingsNav.tsx");
    const backButton = settingsNav.slice(settingsNav.indexOf("onClick={leaveSettings}"));

    expect(backButton).toMatch(
      /^onClick=\{leaveSettings\}\s+className="ml-\(--desktop-mac-left-inset\) /,
    );
  });

  it("sizes the Settings back button to its content instead of the whole row", async () => {
    const settingsNav = await source("settings/SettingsNav.tsx");
    const backButton = settingsNav.slice(settingsNav.indexOf("onClick={leaveSettings}"));
    const className = /className="([^"]*)"/.exec(backButton)?.[1]?.split(" ") ?? [];

    expect(className).toContain("self-start");
    expect(className).not.toContain("w-full");
  });

  it("lifts the Settings back button above the desktop drag strip", async () => {
    const settingsNav = await source("settings/SettingsNav.tsx");
    const backButton = settingsNav.slice(settingsNav.indexOf("onClick={leaveSettings}"));
    const className = /className="([^"]*)"/.exec(backButton)?.[1]?.split(" ") ?? [];

    expect(className).toEqual(expect.arrayContaining(["desktop-no-drag", "relative", "z-30"]));
  });
});
