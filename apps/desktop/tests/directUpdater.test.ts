import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  createDirectUpdater,
  type DirectUpdaterOptions,
  resolveInstallTarget,
} from "../src/bun/directUpdater.ts";
import { renderMacRelaunchScript, renderWindowsRelaunchScript } from "../src/bun/updateRelaunch.ts";

const REPO = "aidan-neel/scuttle";
const DOWNLOAD = `https://github.com/${REPO}/releases/latest/download`;
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const makeTempDir = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-direct-updater-"));
  tempDirs.push(dir);
  return dir;
};

const writeFiles = (root: string, files: Readonly<Record<string, string>>) => {
  for (const [rel, contents] of Object.entries(files)) {
    const path = NodePath.join(root, rel);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, contents);
  }
};

const MAC_APP_FILES = {
  "Scuttle.app/Contents/MacOS/launcher": "#!/bin/sh",
  "Scuttle.app/Contents/MacOS/bun": "bun",
  "Scuttle.app/Contents/Resources/version.json": '{"version":"0.4.2"}',
};

const installedMacApp = (): { readonly root: string; readonly execPath: string } => {
  const root = makeTempDir();
  writeFiles(NodePath.join(root, "Applications"), MAC_APP_FILES);
  return { root, execPath: NodePath.join(root, "Applications/Scuttle.app/Contents/MacOS/bun") };
};

const buildArchive = async () => {
  const src = makeTempDir();
  writeFiles(src, MAC_APP_FILES);
  const tarPath = NodePath.join(src, "payload.tar");
  const proc = Bun.spawn(["tar", "-cf", tarPath, "-C", src, "Scuttle.app"]);
  expect(await proc.exited).toBe(0);
  const tar = NodeFS.readFileSync(tarPath);
  return {
    archive: Bun.zstdCompressSync(tar),
    checksum: {
      hash: "abc",
      tarSha256: new Bun.CryptoHasher("sha256").update(tar).digest("hex"),
      tarSize: tar.byteLength,
    },
  };
};

const fakeFetch = (routes: Readonly<Record<string, () => Response>>): typeof fetch =>
  (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return routes[url]?.() ?? new Response("not found", { status: 404 });
  }) as typeof fetch;

const releaseRoutes = (archive: Uint8Array, checksum: object) => ({
  [`${DOWNLOAD}/stable-macos-arm64-update.json`]: () =>
    Response.json({
      version: "0.4.2",
      artifact: { file: "stable-macos-arm64-Scuttle.app.tar.zst" },
    }),
  [`https://api.github.com/repos/${REPO}/releases/latest`]: () =>
    Response.json({
      tag_name: "v0.4.2",
      html_url: `https://github.com/${REPO}/releases/tag/v0.4.2`,
      body: "Faster updates",
    }),
  [`${DOWNLOAD}/stable-macos-arm64-Scuttle.app.tar.zst`]: () =>
    new Response(archive, { headers: { "content-length": String(archive.byteLength) } }),
  [`${DOWNLOAD}/stable-macos-arm64-checksum.json`]: () => Response.json(checksum),
});

const macOptions = (
  overrides: Partial<DirectUpdaterOptions> & Pick<DirectUpdaterOptions, "execPath" | "fetchFn">,
): DirectUpdaterOptions => ({
  repo: REPO,
  platform: "darwin",
  arch: "arm64",
  userDataDir: makeTempDir(),
  pid: 4242,
  tarPath: "tar",
  quit: () => {},
  ...overrides,
});

describe("resolveInstallTarget", () => {
  it("finds the enclosing .app bundle from the running executable", () => {
    const { root, execPath } = installedMacApp();
    expect(resolveInstallTarget("darwin", execPath)).toEqual({
      appPath: NodePath.join(root, "Applications/Scuttle.app"),
      blocker: null,
    });
  });

  it("finds the Windows app root from bin/bun.exe", () => {
    const root = makeTempDir();
    writeFiles(root, { "Scuttle/bin/launcher.exe": "MZ", "Scuttle/Resources/version.json": "{}" });
    expect(resolveInstallTarget("win32", NodePath.join(root, "Scuttle/bin/bun.exe"))).toEqual({
      appPath: NodePath.join(root, "Scuttle"),
      blocker: null,
    });
  });

  it("finds the Windows DevApp and App installs under LOCALAPPDATA", () => {
    const root = makeTempDir();
    for (const folder of ["Scuttle/DevApp", "Scuttle/App"]) {
      writeFiles(root, {
        [`${folder}/bin/launcher.exe`]: "MZ",
        [`${folder}/Resources/version.json`]: "{}",
      });
      expect(resolveInstallTarget("win32", NodePath.join(root, folder, "bin/bun.exe"))).toEqual({
        appPath: NodePath.join(root, folder),
        blocker: null,
      });
    }
  });

  it("asks to move the app when its folder is read-only, without a download link", () => {
    const { root, execPath } = installedMacApp();
    const parent = NodePath.join(root, "Applications");
    NodeFS.chmodSync(parent, 0o555);
    try {
      const blocker = resolveInstallTarget("darwin", execPath)?.blocker;
      expect(blocker).toContain("Move Scuttle to Applications, then check again.");
      expect(blocker).not.toMatch(/GitHub|[Dd]ownload/u);
    } finally {
      NodeFS.chmodSync(parent, 0o755);
    }
  });

  it("asks for write access when the Windows install folder is read-only", () => {
    const root = makeTempDir();
    writeFiles(root, { "Scuttle/bin/launcher.exe": "MZ", "Scuttle/Resources/version.json": "{}" });
    const appPath = NodePath.join(root, "Scuttle");
    NodeFS.chmodSync(appPath, 0o555);
    try {
      const blocker = resolveInstallTarget("win32", NodePath.join(appPath, "bin/bun.exe"))?.blocker;
      expect(blocker).toContain("Give your account write access");
      expect(blocker).not.toMatch(/GitHub|[Dd]ownload/u);
    } finally {
      NodeFS.chmodSync(appPath, 0o755);
    }
  });

  it("finds no install target outside an app bundle", () => {
    expect(resolveInstallTarget("darwin", "/usr/local/bin/bun")).toBeNull();
    expect(resolveInstallTarget("linux", "/usr/bin/bun")).toBeNull();
  });
});

describe("createDirectUpdater", () => {
  it("checks, downloads, verifies, stages, and relaunches a macOS update", async () => {
    const { archive, checksum } = await buildArchive();
    const { root, execPath } = installedMacApp();
    const spawned: Array<readonly [string, ReadonlyArray<string>]> = [];
    let quit = false;
    const options = macOptions({
      execPath,
      fetchFn: fakeFetch(releaseRoutes(archive, checksum)),
      spawnDetached: (command, args) => spawned.push([command, args]),
      quit: () => {
        quit = true;
      },
    });
    const updater = createDirectUpdater(options);

    const checked = await updater.check("0.4.1", "stable");
    expect(checked).toMatchObject({
      version: "0.4.2",
      available: true,
      canAutoUpdate: true,
      releaseNotes: "Faster updates",
    });

    const progress: number[] = [];
    await updater.download((percent) => progress.push(percent));
    expect(progress.at(-1)).toBe(100);
    const stageRoot = NodePath.join(options.userDataDir, "updates/0.4.2");
    expect(
      NodeFS.existsSync(NodePath.join(stageRoot, "extract/Scuttle.app/Contents/MacOS/launcher")),
    ).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(stageRoot, "update.tar.zst"))).toBe(false);

    await updater.apply();
    expect(quit).toBe(true);
    const scriptPath = NodePath.join(options.userDataDir, "updates/apply-update.sh");
    expect(spawned).toEqual([["/bin/sh", [scriptPath]]]);
    const script = NodeFS.readFileSync(scriptPath, "utf8");
    expect(script).toContain(`TARGET='${NodePath.join(root, "Applications/Scuttle.app")}'`);
    expect(script).toContain("PID=4242");
  });

  it("never offers the same or an older version", async () => {
    const { archive, checksum } = await buildArchive();
    const { execPath } = installedMacApp();
    const updater = createDirectUpdater(
      macOptions({ execPath, fetchFn: fakeFetch(releaseRoutes(archive, checksum)) }),
    );

    expect(await updater.check("0.4.2", "stable")).toMatchObject({
      available: false,
      canAutoUpdate: false,
    });
    expect(await updater.check("0.5.0", "stable")).toMatchObject({
      available: false,
      canAutoUpdate: false,
    });
    await expect(updater.download(() => {})).rejects.toThrow("Check for updates first");
  });

  it("uses the GitHub API alone when the update feed is missing", async () => {
    const { execPath } = installedMacApp();
    const updater = createDirectUpdater(
      macOptions({
        execPath,
        fetchFn: fakeFetch({
          [`https://api.github.com/repos/${REPO}/releases/latest`]: () =>
            Response.json({
              tag_name: "v0.4.2",
              html_url: `https://github.com/${REPO}/releases/tag/v0.4.2`,
              assets: [
                {
                  name: "stable-macos-arm64-Scuttle.app.tar.zst",
                  browser_download_url: "https://example.test/archive",
                },
                {
                  name: "stable-macos-arm64-checksum.json",
                  browser_download_url: "https://example.test/checksum",
                },
              ],
            }),
        }),
      }),
    );

    expect(await updater.check("0.4.1", "stable")).toMatchObject({
      available: true,
      canAutoUpdate: true,
    });
  });

  it("reports null when neither GitHub source answers", async () => {
    const { execPath } = installedMacApp();
    const updater = createDirectUpdater(macOptions({ execPath, fetchFn: fakeFetch({}) }));

    expect(await updater.check("0.4.1", "stable")).toBeNull();
  });

  it("updates a dev build in-app to the latest stable release", async () => {
    const { archive, checksum } = await buildArchive();
    const { execPath } = installedMacApp();
    const updater = createDirectUpdater(
      macOptions({ execPath, fetchFn: fakeFetch(releaseRoutes(archive, checksum)) }),
    );

    for (const installed of ["0.4.1-dev", "0.4.2-dev"]) {
      expect(await updater.check(installed, "stable")).toMatchObject({
        version: "0.4.2",
        available: true,
        switchesTrack: false,
        canAutoUpdate: true,
        blocker: null,
      });
    }
    await updater.download(() => {});
  });

  it("offers a one-click switch from a newer beta back to the stable release", async () => {
    const { archive, checksum } = await buildArchive();
    const { execPath } = installedMacApp();
    const updater = createDirectUpdater(
      macOptions({ execPath, fetchFn: fakeFetch(releaseRoutes(archive, checksum)) }),
    );

    expect(await updater.check("0.6.0-beta.1", "stable")).toMatchObject({
      version: "0.4.2",
      available: true,
      switchesTrack: true,
      canAutoUpdate: true,
    });
    expect(await updater.check("0.6.0-dev", "stable")).toMatchObject({ available: false });
  });

  it("downloads the newest beta from the release list on the Beta track", async () => {
    const { archive, checksum } = await buildArchive();
    const { execPath } = installedMacApp();
    const asset = (name: string) => ({
      name,
      browser_download_url: `https://example.test/${name}`,
    });
    const release = (tag: string, extra: object = {}) => ({
      tag_name: tag,
      html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
      assets: [
        asset("canary-macos-arm64-Scuttle Canary.app.tar.zst"),
        asset("canary-macos-arm64-checksum.json"),
        asset("canary-macos-arm64-abc.patch"),
      ],
      ...extra,
    });
    const updater = createDirectUpdater(
      macOptions({
        execPath,
        fetchFn: fakeFetch({
          [`https://api.github.com/repos/${REPO}/releases?per_page=10`]: () =>
            Response.json([
              release("v0.7.0", { draft: true }),
              release("v0.6.0-beta.9"),
              release("v0.6.0-beta.10", { body: "Beta notes" }),
              release("v0.5.1"),
            ]),
          "https://example.test/canary-macos-arm64-Scuttle Canary.app.tar.zst": () =>
            new Response(archive),
          "https://example.test/canary-macos-arm64-checksum.json": () => Response.json(checksum),
        }),
      }),
    );

    expect(await updater.check("0.5.1", "prerelease")).toMatchObject({
      version: "0.6.0-beta.10",
      releaseNotes: "Beta notes",
      available: true,
      canAutoUpdate: true,
    });
    await updater.download(() => {});
  });

  it("explains a release with no in-app archive instead of linking out", async () => {
    const { execPath } = installedMacApp();
    const updater = createDirectUpdater(
      macOptions({
        execPath,
        fetchFn: fakeFetch({
          [`https://api.github.com/repos/${REPO}/releases/latest`]: () =>
            Response.json({ tag_name: "v0.5.1", html_url: `https://github.com/${REPO}` }),
        }),
      }),
    );

    const checked = await updater.check("0.4.2-dev", "stable");
    expect(checked).toMatchObject({ available: true, canAutoUpdate: false });
    expect(checked?.blocker).toContain("Check again later");
    expect(checked?.blocker).not.toMatch(/GitHub|[Dd]ownload/u);
  });

  it("rejects a download whose checksum does not match", async () => {
    const { archive, checksum } = await buildArchive();
    const { execPath } = installedMacApp();
    const options = macOptions({
      execPath,
      fetchFn: fakeFetch(releaseRoutes(archive, { ...checksum, tarSha256: "0".repeat(64) })),
    });
    const updater = createDirectUpdater(options);

    await updater.check("0.4.1", "stable");
    await expect(updater.download(() => {})).rejects.toThrow("checksum");
    expect(NodeFS.existsSync(NodePath.join(options.userDataDir, "updates/0.4.2"))).toBe(false);
    await expect(updater.apply()).rejects.toThrow("No update is downloaded");
  });

  it("rejects archives with entries that escape the staging folder", async () => {
    const { archive, checksum } = await buildArchive();
    const { execPath } = installedMacApp();
    const commands: string[] = [];
    const updater = createDirectUpdater(
      macOptions({
        execPath,
        fetchFn: fakeFetch(releaseRoutes(archive, checksum)),
        run: async (cmd) => {
          commands.push(cmd.join(" "));
          return { ok: true, stdout: "Scuttle.app/\n../../evil\n", stderr: "" };
        },
      }),
    );

    await updater.check("0.4.1", "stable");
    await expect(updater.download(() => {})).rejects.toThrow("unsafe");
    expect(commands.some((cmd) => cmd.includes(" -xf "))).toBe(false);
  });
});

describe("relaunch scripts", () => {
  const plan = {
    pid: 7,
    targetApp: "/Applications/Scuttle's.app",
    stagedApp: "/tmp/updates/0.4.2/extract/Scuttle.app",
    stageRoot: "/tmp/updates/0.4.2",
  };

  it("quotes macOS paths and restores the backup on failure", () => {
    const script = renderMacRelaunchScript({ ...plan, platform: "darwin" });
    expect(script).toContain(`TARGET='/Applications/Scuttle'\\''s.app'`);
    expect(script).toContain('mv "$BACKUP" "$TARGET"');
    expect(script).toContain('open -n "$TARGET"');
  });

  it("swaps the Windows install with rollback and relaunches the launcher", () => {
    const script = renderWindowsRelaunchScript({
      ...plan,
      platform: "win32",
      targetApp: "C:\\Users\\o'neil\\AppData\\Local\\Scuttle",
    });
    expect(script).toContain("$target = 'C:\\Users\\o''neil\\AppData\\Local\\Scuttle'");
    expect(script).toContain("Wait-Process -Id 7");
    expect(script).toContain("Move-Item -LiteralPath $backup -Destination $target");
    expect(script).toContain("Join-Path $target 'bin\\launcher.exe'");
  });
});
