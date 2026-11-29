import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { buildWindowsShortcutScript } from "../../../scripts/desktop-wsl.ts";
import {
  computeNativeDesktopWindowStyle,
  resolveWindowsRelaunchIdentity,
} from "../src/bun/windowsTaskbar.ts";

describe("Windows taskbar identity and relaunch metadata", () => {
  it("resolves sibling launcher.exe and app.ico for taskbar pinning and naming", () => {
    const existing = new Set([
      "C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\bin\\launcher.exe",
      "C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\Resources\\app.ico",
    ]);

    const resolved = resolveWindowsRelaunchIdentity({
      execPath: "C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\bin\\bun.exe",
      appUserModelId: "dev.scuttle.app.dev",
      displayName: "Scuttle Dev",
      iconPath: "C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\Resources\\app.ico",
      existsSync: (p) => existing.has(p),
    });

    expect(resolved).toEqual({
      appUserModelId: "dev.scuttle.app.dev",
      displayName: "Scuttle Dev",
      relaunchCommand: '"C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\bin\\launcher.exe"',
      relaunchIconResource:
        "C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\Resources\\app.ico,0",
    });
  });

  it("falls back to launcher.exe icon when app.ico is absent and omits relaunch when launcher.exe is absent", () => {
    const withLauncherOnly = resolveWindowsRelaunchIdentity({
      execPath: "C:\\Program Files\\Scuttle\\bin\\bun.exe",
      appUserModelId: "dev.scuttle.app",
      displayName: "Scuttle",
      iconPath: null,
      existsSync: (p) => p.endsWith("launcher.exe"),
    });
    expect(withLauncherOnly).toEqual({
      appUserModelId: "dev.scuttle.app",
      displayName: "Scuttle",
      relaunchCommand: '"C:\\Program Files\\Scuttle\\bin\\launcher.exe"',
      relaunchIconResource: "C:\\Program Files\\Scuttle\\bin\\launcher.exe,0",
    });

    const withoutLauncher = resolveWindowsRelaunchIdentity({
      execPath: "C:\\tools\\bun.exe",
      appUserModelId: "dev.scuttle.app.dev",
      displayName: "Scuttle Dev",
      iconPath: null,
      existsSync: () => false,
    });
    expect(withoutLauncher).toEqual({
      appUserModelId: "dev.scuttle.app.dev",
      displayName: "Scuttle Dev",
      relaunchCommand: null,
      relaunchIconResource: null,
    });
  });

  it("embeds AppUserModelID and relaunch properties in the Windows shortcut script", () => {
    const script = buildWindowsShortcutScript({
      shortcutPathWin: "C:\\StartMenu\\Scuttle Dev.lnk",
      targetPathWin: "C:\\App\\bin\\launcher.exe",
      workingDirectoryWin: "C:\\App",
      description: "Scuttle Dev (dev)",
      iconLocationWin: "C:\\App\\Resources\\app.ico,0",
      appUserModelId: "dev.scuttle.app.dev",
      displayName: "Scuttle Dev",
    });

    expect(script).toContain("ScuttleShortcutProps");
    expect(script).toContain("'dev.scuttle.app.dev'");
    expect(script).toContain("'\"C:\\App\\bin\\launcher.exe\"'");
    expect(script).toContain("'Scuttle Dev'");
    expect(script).toContain("'C:\\App\\Resources\\app.ico,0'");
  });

  it("stages the full src/bun directory in WSL compile and dev scripts", () => {
    const repoRoot = NodePath.resolve(import.meta.dir, "../../..");
    const compileScript = NodeFS.readFileSync(
      NodePath.join(repoRoot, "scripts/compile-desktop.ts"),
      "utf8",
    );
    const devScript = NodeFS.readFileSync(
      NodePath.join(repoRoot, "scripts/dev-desktop.ts"),
      "utf8",
    );

    expect(compileScript).toContain(
      'NodeFS.cpSync(NodePath.join(DESKTOP_DIR, "src/bun"), stageBunDir',
    );
    expect(devScript).toContain('NodeFS.cpSync(NodePath.join(desktopDir, "src/bun"), stageBunDir');
  });

  it("restores WS_SYSMENU, WS_MINIMIZEBOX, and WS_MAXIMIZEBOX on Electrobun hiddenInset windows", () => {
    expect(computeNativeDesktopWindowStyle(0x16c40000)).toBe(0x16cf0000);
    expect(computeNativeDesktopWindowStyle(0x17c40000)).toBe(0x17cf0000);
    expect(computeNativeDesktopWindowStyle(0x16cf0000)).toBeNull();
    expect(computeNativeDesktopWindowStyle(0x80000000)).toBeNull();
  });

  it("avoids unpumped COM STA leaks and blocking cross-thread Win32 sends", () => {
    const taskbarSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dir, "../src/bun/windowsTaskbar.ts"),
      "utf8",
    );
    const iconSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dir, "../src/bun/windowIcon.ts"),
      "utf8",
    );

    expect(taskbarSource).toContain("CoUninitialize");
    expect(taskbarSource).toContain("SWP_ASYNCWINDOWPOS");
    expect(iconSource).toContain("SendNotifyMessageW");
    expect(iconSource).not.toContain("SendMessageW");
  });
});
