import { describe, expect, it } from "bun:test";
import { MAC_TRAFFIC_LIGHTS } from "@scuttle/contracts";
import {
  desktopChromeStyle,
  desktopChromeVars,
  resolveDesktopChromeFlags,
} from "../../../src/components/shell/desktopChromeVars.ts";

const varsFor = (...args: Parameters<typeof resolveDesktopChromeFlags>) =>
  desktopChromeVars(resolveDesktopChromeFlags(...args));

describe("desktopChromeVars", () => {
  it("insets the left edge past the traffic-light hit areas on macOS desktop", () => {
    const vars = varsFor("darwin", true);

    expect(vars["--desktop-mac-left-inset"]).toBe("80px");
    expect(vars["--desktop-mac-canvas-inset"]).toBe("71px");
    expect(vars["--desktop-controls-inset"]).toBe("0px");
  });

  it("sizes the macOS titlebar band so its centerline runs through the traffic lights", () => {
    const vars = varsFor("darwin", true);

    expect(vars["--desktop-mac-titlebar-height"]).toBe(`${MAC_TRAFFIC_LIGHTS.centerY * 2}px`);
  });

  it("adds no desktop inset in a plain browser without a desktop bridge", () => {
    const vars = varsFor(null, false);

    expect(vars).toEqual({
      "--desktop-controls-inset": "0px",
      "--desktop-controls-top-inset": "0px",
      "--desktop-mac-titlebar-height": "0px",
      "--desktop-mac-left-inset": "0px",
      "--desktop-mac-canvas-inset": "0px",
    });
  });

  it.each(["win32", "linux"] as const)(
    "reserves right-side window controls but no macOS inset on %s",
    (platform) => {
      const vars = varsFor(platform, true);

      expect(vars["--desktop-mac-left-inset"]).toBe("0px");
      expect(vars["--desktop-mac-canvas-inset"]).toBe("0px");
      expect(vars["--desktop-mac-titlebar-height"]).toBe("0px");
      expect(vars["--desktop-controls-inset"]).toBe("9.125rem");
    },
  );

  it("keeps the same insets on Windows whether the window is maximized or not", () => {
    const flags = resolveDesktopChromeFlags("win32", true);
    const windowed = desktopChromeStyle(flags, { top: 0, right: 0, bottom: 0, left: 0 });
    const maximized = desktopChromeStyle(flags, { top: 0, right: 0, bottom: 40, left: 0 });

    const { paddingBottom, ...maximizedVars } = maximized;

    expect(maximizedVars).toEqual(windowed);
    expect(paddingBottom).toBe("40px");
  });
});

describe("resolveDesktopChromeFlags", () => {
  it("hides the Scuttle logo on macOS so the traffic lights take its slot", () => {
    expect(resolveDesktopChromeFlags("darwin", true)).toEqual({
      showWindowControls: false,
      isMacInset: true,
      showLogo: false,
    });
  });

  it.each([
    ["win32", true],
    ["linux", true],
    [null, false],
  ] as const)("keeps the Scuttle logo on %s", (platform, hasControlsApi) => {
    expect(resolveDesktopChromeFlags(platform, hasControlsApi).showLogo).toBe(true);
  });

  it("shows window controls on Windows only when the bridge can drive them", () => {
    expect(resolveDesktopChromeFlags("win32", true).showWindowControls).toBe(true);
    expect(resolveDesktopChromeFlags("win32", false).showWindowControls).toBe(false);
    expect(resolveDesktopChromeFlags(null, false).showWindowControls).toBe(false);
  });
});

const source = (path: string) =>
  Bun.file(new URL(`../../../src/components/${path}`, import.meta.url)).text();

describe("narrow headers", () => {
  it("pad the shell narrow header past the macOS traffic lights", async () => {
    const shellLayout = await source("shell/ShellLayout.tsx");
    const header = shellLayout.slice(
      shellLayout.indexOf("onDoubleClick={handleDesktopDragDoubleClick}"),
    );

    expect(header).toMatch(
      /className="[^"]*pl-\[calc\(0\.5rem\+var\(--desktop-mac-left-inset\)\)\][^"]*md:hidden"/,
    );
  });

  it("center the shell narrow header on the macOS traffic lights", async () => {
    const shellLayout = await source("shell/ShellLayout.tsx");
    const header = shellLayout.slice(
      shellLayout.indexOf("onDoubleClick={handleDesktopDragDoubleClick}"),
    );

    expect(header).toMatch(
      /className="desktop-drag relative z-10 flex h-\[max\(2\.75rem,var\(--desktop-mac-titlebar-height\)\)\] [^"]*md:hidden"/,
    );
  });

  it("center the Settings back button on the macOS traffic lights", async () => {
    const settingsNav = await source("settings/SettingsNav.tsx");

    expect(settingsNav).toContain(
      "pt-[max(0.375rem,calc(var(--desktop-mac-titlebar-height)/2-1rem))]",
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
