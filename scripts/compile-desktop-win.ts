import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { DesktopChannelMeta, DesktopCompileOptions } from "./desktop-compile-args.ts";
import { log, readGitShortCommit, REPO_ARTIFACTS_DIR } from "./compile-desktop-shared.ts";
import {
  createWindowsShortcut,
  launchWindowsExecutable,
  readWindowsHostEnv,
  removeWindowsDirectory,
  stopWindowsProcessesInDir,
  syncWindowsDirectory,
  toHostFsPath,
  toWindowsPath,
} from "./desktop-wsl.ts";

export const resolveWindowsInstallPaths = async (
  meta: DesktopChannelMeta,
  customInstallDir: string | undefined,
) => {
  const winEnv = await readWindowsHostEnv();
  const installDirWin =
    customInstallDir !== undefined
      ? await toWindowsPath(customInstallDir)
      : `${winEnv.localAppDataWin}\\Scuttle\\${meta.windowsFolderName}`;
  const installDirFs = await toHostFsPath(installDirWin);
  const startMenuShortcutWin = `${winEnv.appDataWin}\\Microsoft\\Windows\\Start Menu\\Programs\\${meta.shortcutName}.lnk`;
  const desktopShortcutWin = `${winEnv.desktopWin}\\${meta.shortcutName}.lnk`;
  const userDataDirWin = `${winEnv.localAppDataWin}\\${meta.identifier}`;
  return {
    winEnv,
    installDirWin,
    installDirFs,
    startMenuShortcutWin,
    desktopShortcutWin,
    userDataDirWin,
  };
};

export const uninstallWindows = async (
  meta: DesktopChannelMeta,
  options: DesktopCompileOptions,
): Promise<void> => {
  const paths = await resolveWindowsInstallPaths(meta, options.installDir);
  const stopped = await stopWindowsProcessesInDir(paths.installDirWin);
  if (stopped > 0) {
    log(`Stopped ${stopped} running ${meta.displayName} process(es).`);
  }
  await removeWindowsDirectory(paths.installDirWin);

  for (const shortcutWin of [paths.startMenuShortcutWin, paths.desktopShortcutWin]) {
    const shortcutFs = await toHostFsPath(shortcutWin);
    if (NodeFS.existsSync(shortcutFs)) {
      NodeFS.rmSync(shortcutFs, { force: true });
      log(`Removed shortcut: ${shortcutWin}`);
    }
  }

  if (options.purgeData) {
    await removeWindowsDirectory(paths.userDataDirWin);
    log(`Removed app data: ${paths.userDataDirWin}`);
  } else {
    log(`App data preserved at: ${paths.userDataDirWin} (pass --purge-data to remove)`);
  }
  log(`Uninstalled ${meta.displayName} from ${paths.installDirWin}`);
};

export const installWindowsBundle = async (
  meta: DesktopChannelMeta,
  options: DesktopCompileOptions,
  build: {
    readonly paths: Awaited<ReturnType<typeof resolveWindowsInstallPaths>>;
    readonly builtBundleDir: string;
    readonly copiedArtifacts: readonly string[];
  },
): Promise<void> => {
  const { paths, builtBundleDir, copiedArtifacts } = build;
  const wasInstalled = NodeFS.existsSync(paths.installDirFs);
  const stopped = await stopWindowsProcessesInDir(paths.installDirWin);
  if (stopped > 0) {
    log(`Stopped ${stopped} running ${meta.displayName} process(es) before updating.`);
  }

  const builtBundleWinPath = await toWindowsPath(builtBundleDir);
  log(`${wasInstalled ? "Updating" : "Installing"} ${meta.displayName} -> ${paths.installDirWin}`);
  await syncWindowsDirectory(builtBundleWinPath, paths.installDirWin);

  // Electrobun's Windows launcher allocates a visible console window whenever
  // Resources/version.json declares channel === "dev". Switch the installed
  // bundle's launcher channel to "canary" unless --console was requested;
  // runtime.scuttleChannel in build.json preserves the real channel for the app.
  if (options.env === "dev" && !options.console) {
    const versionJsonPath = NodePath.join(paths.installDirFs, "Resources/version.json");
    if (NodeFS.existsSync(versionJsonPath)) {
      const versionJson = JSON.parse(NodeFS.readFileSync(versionJsonPath, "utf8")) as Record<
        string,
        unknown
      >;
      if (versionJson["channel"] === "dev") {
        versionJson["channel"] = "canary";
        NodeFS.writeFileSync(versionJsonPath, JSON.stringify(versionJson));
      }
    }
  }

  const commit = await readGitShortCommit();
  NodeFS.writeFileSync(
    NodePath.join(paths.installDirFs, "scuttle-install.json"),
    JSON.stringify(
      {
        name: meta.displayName,
        identifier: meta.identifier,
        env: options.env,
        version: meta.version,
        commit,
        builtAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  const launcherWinPath = `${paths.installDirWin}\\bin\\launcher.exe`;
  const appIconFsPath = NodePath.join(paths.installDirFs, "Resources/app.ico");
  const iconLocationWin = NodeFS.existsSync(appIconFsPath)
    ? `${paths.installDirWin}\\Resources\\app.ico,0`
    : `${launcherWinPath},0`;
  if (options.shortcut) {
    await createWindowsShortcut({
      shortcutPathWin: paths.startMenuShortcutWin,
      targetPathWin: launcherWinPath,
      workingDirectoryWin: paths.installDirWin,
      description: `${meta.displayName} (${options.env})`,
      iconLocationWin,
      appUserModelId: meta.identifier,
      displayName: meta.displayName,
    });
  }
  if (options.desktopShortcut) {
    await createWindowsShortcut({
      shortcutPathWin: paths.desktopShortcutWin,
      targetPathWin: launcherWinPath,
      workingDirectoryWin: paths.installDirWin,
      description: `${meta.displayName} (${options.env})`,
      iconLocationWin,
      appUserModelId: meta.identifier,
      displayName: meta.displayName,
    });
  }

  log(`\n${meta.displayName} ${wasInstalled ? "updated" : "installed"}!`);
  log(`  Install dir: ${paths.installDirWin}`);
  log(`  Launcher:    ${launcherWinPath}`);
  if (options.shortcut) {
    log(`  Start Menu:  ${meta.shortcutName}`);
  }
  if (options.desktopShortcut) {
    log(`  Desktop:     ${paths.desktopShortcutWin}`);
  }
  log(`  App data:    ${paths.userDataDirWin}`);
  if (copiedArtifacts.length > 0) {
    log(`  Artifacts:   ${REPO_ARTIFACTS_DIR}`);
    for (const artifact of copiedArtifacts) {
      log(`    - ${NodePath.basename(artifact)}`);
    }
  }

  if (options.launch) {
    log(`\nLaunching ${meta.displayName}...`);
    await launchWindowsExecutable(launcherWinPath, paths.installDirWin);
  } else {
    log(
      `\nTip: Launch "${meta.shortcutName}" from Windows Start Menu, or run \`bun run desktop:install\` to compile, update, and launch.`,
    );
  }
};
