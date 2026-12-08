import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const PUBLIC_DIR = NodePath.join(import.meta.dirname, "../public");
const RELEASE_URL = "https://github.com/aidan-neel/scuttle/releases/download/v0.6.0";

const RELEASE_ASSETS = [
  "Scuttle_0.6.0_x64-setup.exe",
  "Scuttle_0.6.0_x64-setup.exe.sig",
  "Scuttle_0.6.0_aarch64.dmg",
  "Scuttle.app.tar.gz",
  "Scuttle.app.tar.gz.sig",
  "Scuttle_0.6.0_amd64.AppImage",
  "Scuttle_0.6.0_amd64.AppImage.sig",
  "Scuttle_0.6.0_amd64.deb",
  "latest.json",
  "scuttle-darwin-arm64",
  "scuttle-linux-x64",
  "scuttle-cli-windows-x64.exe",
  "SHA256SUMS",
  "win-x64-Scuttle-Setup.zip",
] as const;

const readPublic = (name: string) => NodeFS.readFileSync(NodePath.join(PUBLIC_DIR, name), "utf8");

const powershellSetupPattern = (): RegExp => {
  const literal = /\$setupPattern = '([^']+)'/.exec(readPublic("install.ps1"))?.[1];
  if (literal === undefined) throw new Error("install.ps1 has no $setupPattern");
  return new RegExp(literal, "i");
};

// Loads install.sh without running main, then filters release URLs with its asset_pattern.
const shellMatches = (os: string, arch: string): readonly string[] => {
  const script = `${installerFunctions()}\ngrep -Ei "$(asset_pattern "$1" "$2")" || true`;
  const result = Bun.spawnSync(["sh", "-c", script, "install.sh", os, arch], {
    stdin: new TextEncoder().encode(
      RELEASE_ASSETS.map((name) => `${RELEASE_URL}/${name}`).join("\n"),
    ),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.stderr.toString()).toBe("");
  return result.stdout
    .toString()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((url) => url.slice(RELEASE_URL.length + 1));
};

const installerFunctions = () => readPublic("install.sh").replace(/^main "\$@"$/m, "");

// Runs install_linux_asset against a throwaway HOME, with curl and the FUSE probe stubbed.
const installAppImage = (fuseStatus: 0 | 1) => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-install-"));
  const script = `${installerFunctions()}
curl() {
  while [ "$1" != "-o" ]; do shift; done
  : >"$2"
}
has_fuse2() { return ${fuseStatus}; }
install_linux_asset "${RELEASE_URL}/Scuttle_0.6.0_amd64.AppImage"`;
  try {
    const result = Bun.spawnSync(["sh", "-c", script], {
      env: { PATH: process.env.PATH ?? "", HOME: home },
      stdout: "pipe",
      stderr: "pipe",
    });
    return { exitCode: result.exitCode, output: result.stdout.toString() };
  } finally {
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
};

describe("install.ps1", () => {
  test("downloads only the single-file Tauri NSIS installer", () => {
    const pattern = powershellSetupPattern();
    expect(RELEASE_ASSETS.filter((name) => pattern.test(name))).toEqual([
      "Scuttle_0.6.0_x64-setup.exe",
    ]);
  });

  test("runs the installer silently and no longer unzips or prepares Electrobun", () => {
    const script = readPublic("install.ps1");
    expect(script).toContain("-ArgumentList '/S'");
    expect(script).not.toContain("Expand-Archive");
    expect(script).not.toContain("desktop:prepare");
    expect(script).toContain("Test-Command 'cargo'");
  });
});

describe("install.sh", () => {
  test("picks the Apple Silicon disk image on arm64 macOS", () => {
    expect(shellMatches("darwin", "arm64")).toEqual(["Scuttle_0.6.0_aarch64.dmg"]);
  });

  test("picks the AppImage on x64 Linux", () => {
    expect(shellMatches("linux", "x64")).toEqual(["Scuttle_0.6.0_amd64.AppImage"]);
  });

  test("picks the NSIS installer under WSL before handing off to install.ps1", () => {
    expect(shellMatches("wsl", "x64")).toEqual(["Scuttle_0.6.0_x64-setup.exe"]);
    expect(readPublic("install.sh")).toContain("irm https://usescuttle.com/install.ps1 | iex");
  });

  test("falls back to a source build on systems with no prebuilt app", () => {
    expect(shellMatches("darwin", "x64")).toEqual([]);
    expect(shellMatches("linux", "arm64")).toEqual([]);
  });

  test("installs the AppImage and explains the fix when FUSE 2 is missing", () => {
    const { exitCode, output } = installAppImage(1);
    expect(exitCode).toBe(0);
    expect(output).toContain("sudo apt install libfuse2");
    expect(output).toContain("https://github.com/aidan-neel/scuttle/releases/latest");
  });

  test("says nothing about FUSE when libfuse.so.2 is present", () => {
    const { exitCode, output } = installAppImage(0);
    expect(exitCode).toBe(0);
    expect(output).not.toContain("libfuse");
  });

  test("builds from source without the Electrobun devkit step", () => {
    const script = readPublic("install.sh");
    expect(script).not.toContain("desktop:prepare");
    expect(script).toContain("has cargo");
  });
});
