import { describe, expect, test } from "bun:test";

import {
  downloadUrl,
  INSTALLERS,
  detectPlatform,
  INSTALL_COMMANDS,
  INSTALL_TARGETS,
  installTargetFor,
  PLATFORMS,
  VERSION,
} from "../src/lib/download.ts";

const UA = {
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
  chromebook:
    "Mozilla/5.0 (X11; CrOS x86_64 15917.71.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
  linux: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15",
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
} as const;

describe("detectPlatform", () => {
  test("reads the desktop OS from the user agent", () => {
    expect(detectPlatform({ userAgent: UA.windows })).toBe("windows");
    expect(detectPlatform({ userAgent: UA.mac })).toBe("macos");
    expect(detectPlatform({ userAgent: UA.linux })).toBe("linux");
    expect(detectPlatform({ userAgent: UA.chromebook })).toBe("linux");
  });

  test("prefers the client hint platform over the user agent string", () => {
    expect(detectPlatform({ uaPlatform: "macOS", userAgent: UA.windows })).toBe("macos");
    expect(detectPlatform({ uaPlatform: "Linux", userAgent: UA.windows })).toBe("linux");
  });

  test("ignores an unknown client hint and falls back to the user agent", () => {
    expect(detectPlatform({ uaPlatform: "Unknown", userAgent: UA.mac })).toBe("macos");
  });

  test("falls back to Windows on phones and tablets that cannot run the desktop app", () => {
    expect(detectPlatform({ userAgent: UA.android })).toBe("windows");
    expect(detectPlatform({ userAgent: UA.iphone })).toBe("windows");
    expect(detectPlatform({ maxTouchPoints: 5, userAgent: UA.mac })).toBe("windows");
  });

  test("falls back to Windows when the user agent is empty", () => {
    expect(detectPlatform({ userAgent: "" })).toBe("windows");
  });
});

describe("install commands", () => {
  test("routes Windows to PowerShell and macOS or Linux to the shell script", () => {
    expect(installTargetFor("windows")).toBe("windows");
    expect(installTargetFor("macos")).toBe("unix");
    expect(installTargetFor("linux")).toBe("unix");
  });

  test("pipes the usescuttle.com scripts into the platform shell", () => {
    expect(INSTALL_COMMANDS.windows.command).toBe("irm https://usescuttle.com/install.ps1 | iex");
    expect(INSTALL_COMMANDS.unix.command).toBe("curl -fsSL https://usescuttle.com/install.sh | sh");
  });

  test("names the shell for every install target and labels every download platform", () => {
    for (const target of INSTALL_TARGETS)
      expect(INSTALL_COMMANDS[target].shell.length).toBeGreaterThan(0);
    for (const platform of PLATFORMS) expect(INSTALLERS[platform].label.length).toBeGreaterThan(0);
  });

  test("links to the desktop installer for the selected architecture and version", () => {
    const prefix = `https://github.com/aidan-neel/scuttle/releases/download/${VERSION}/Scuttle_${VERSION.slice(1)}_`;
    expect(downloadUrl("windows")).toBe(`${prefix}x64-setup.exe`);
    expect(downloadUrl("macos")).toBe(`${prefix}aarch64.dmg`);
    expect(downloadUrl("linux")).toBe(`${prefix}amd64.AppImage`);
  });
});
