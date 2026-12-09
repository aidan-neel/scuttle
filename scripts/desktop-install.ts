import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { log, replaceDirCleanly, rmWithRetry } from "./compile-desktop-shared.ts";
import type { DesktopChannelMeta, DesktopCompileOptions } from "./desktop-compile-args.ts";
import { type DesktopPlatform, findBuildArtifact, type TauriBuild } from "./desktop-tauri.ts";
import { installNsisSilently, uninstallNsisSilently } from "./desktop-unpack.ts";
import {
  launchWindowsExecutable,
  readWindowsHostDirs,
  removeWindowsDirectory,
  stopWindowsProcessesInDir,
  toHostFsPath,
  toWindowsPath,
} from "./desktop-wsl.ts";
import { resolveBundleLayout } from "./e2e/desktopBundle.ts";

type InstallOptions = Pick<DesktopCompileOptions, "installDir" | "launch" | "purgeData">;

const HOME = NodeOS.homedir();

const windowsPaths = async (meta: DesktopChannelMeta, installDir: string | undefined) => {
  const win = await readWindowsHostDirs();
  const installDirWin =
    installDir === undefined
      ? `${win.localAppDataWin}\\${meta.productName}`
      : await toWindowsPath(installDir);
  return {
    installDirWin,
    installDirFs: await toHostFsPath(installDirWin),
    dataDirsWin: [
      `${win.appDataWin}\\${meta.identifier}`,
      `${win.localAppDataWin}\\${meta.identifier}`,
    ],
  };
};

const macPaths = (meta: DesktopChannelMeta, installDir: string | undefined) => ({
  appPath: installDir ?? NodePath.join(HOME, "Applications", `${meta.productName}.app`),
  dataDirs: ["Library/Application Support", "Library/Caches", "Library/WebKit"].map((dir) =>
    NodePath.join(HOME, dir, meta.identifier),
  ),
});

const linuxPaths = (meta: DesktopChannelMeta, installDir: string | undefined) => {
  const slug = meta.productName.toLowerCase().replace(/\s+/g, "-");
  const dir = installDir ?? NodePath.join(HOME, ".local/share/scuttle/desktop");
  return {
    appImage: NodePath.join(dir, `${slug}.AppImage`),
    desktopEntry: NodePath.join(HOME, ".local/share/applications", `${meta.identifier}.desktop`),
    dataDirs: [".local/share", ".config", ".cache"].map((root) =>
      NodePath.join(HOME, root, meta.identifier),
    ),
  };
};

export const renderDesktopEntry = (meta: DesktopChannelMeta, appImage: string): string =>
  `[Desktop Entry]
Type=Application
Name=${meta.productName}
Exec="${appImage}"
Icon=scuttle
Terminal=false
Categories=Development;
StartupWMClass=scuttle
`;

const installWindows = async (
  meta: DesktopChannelMeta,
  build: TauriBuild,
  opts: InstallOptions,
) => {
  const paths = await windowsPaths(meta, opts.installDir);
  const stopped = await stopWindowsProcessesInDir(paths.installDirWin);
  if (stopped > 0) log(`Stopped ${stopped} running ${meta.productName} process(es).`);

  const wasInstalled = NodeFS.existsSync(paths.installDirFs);
  await installNsisSilently(findBuildArtifact(build, /-setup\.exe$/), paths.installDirFs);
  log(`\n${meta.productName} ${wasInstalled ? "updated" : "installed"}: ${paths.installDirWin}`);
  log(`  Start Menu: ${meta.productName}`);
  log(`  App data:   ${paths.dataDirsWin.join(", ")}`);
  if (!opts.launch) return;

  const executable = NodePath.basename(resolveBundleLayout(paths.installDirFs).executable);
  await launchWindowsExecutable(`${paths.installDirWin}\\${executable}`, paths.installDirWin);
};

const installMac = async (meta: DesktopChannelMeta, build: TauriBuild, opts: InstallOptions) => {
  const { appPath } = macPaths(meta, opts.installDir);
  const wasInstalled = NodeFS.existsSync(appPath);
  await replaceDirCleanly(
    NodePath.join(build.bundleRoot, "macos", `${meta.productName}.app`),
    appPath,
  );
  log(`\n${meta.productName} ${wasInstalled ? "updated" : "installed"}: ${appPath}`);
  if (opts.launch) Bun.spawn(["open", appPath], { stdio: ["ignore", "ignore", "ignore"] }).unref();
};

const installLinux = async (meta: DesktopChannelMeta, build: TauriBuild, opts: InstallOptions) => {
  const paths = linuxPaths(meta, opts.installDir);
  const wasInstalled = NodeFS.existsSync(paths.appImage);
  NodeFS.mkdirSync(NodePath.dirname(paths.appImage), { recursive: true });
  NodeFS.copyFileSync(findBuildArtifact(build, /\.AppImage$/), paths.appImage);
  NodeFS.chmodSync(paths.appImage, 0o755);
  NodeFS.mkdirSync(NodePath.dirname(paths.desktopEntry), { recursive: true });
  NodeFS.writeFileSync(paths.desktopEntry, renderDesktopEntry(meta, paths.appImage));
  const iconSource = NodePath.join(import.meta.dirname, "../apps/desktop/assets/icon.png");
  if (NodeFS.existsSync(iconSource)) {
    const iconTarget = NodePath.join(HOME, ".local/share/icons/hicolor/256x256/apps/scuttle.png");
    NodeFS.mkdirSync(NodePath.dirname(iconTarget), { recursive: true });
    NodeFS.copyFileSync(iconSource, iconTarget);
  }

  log(`\n${meta.productName} ${wasInstalled ? "updated" : "installed"}: ${paths.appImage}`);
  log(`  Launcher entry: ${paths.desktopEntry}`);
  if (opts.launch) {
    Bun.spawn([paths.appImage], { stdio: ["ignore", "ignore", "ignore"] }).unref();
  }
};

export const installDesktopBuild = (
  meta: DesktopChannelMeta,
  build: TauriBuild,
  options: InstallOptions,
): Promise<void> => {
  const installers: Record<DesktopPlatform, typeof installWindows> = {
    windows: installWindows,
    macos: installMac,
    linux: installLinux,
  };
  return installers[build.platform](meta, build, options);
};

const uninstallWindows = async (meta: DesktopChannelMeta, opts: InstallOptions) => {
  const paths = await windowsPaths(meta, opts.installDir);
  await stopWindowsProcessesInDir(paths.installDirWin);
  const removed = await uninstallNsisSilently(paths.installDirFs, { wait: false });
  log(
    removed
      ? `Uninstalled ${meta.productName} from ${paths.installDirWin}`
      : `${meta.productName} is not installed in ${paths.installDirWin}.`,
  );
  if (!opts.purgeData) {
    log(`App data kept at ${paths.dataDirsWin.join(", ")} (pass --purge-data to remove it).`);
    return;
  }
  for (const dir of paths.dataDirsWin) await removeWindowsDirectory(dir);
  log(`Removed app data: ${paths.dataDirsWin.join(", ")}`);
};

const removeLocal = async (
  targets: readonly string[],
  dataDirs: readonly string[],
  purge: boolean,
) => {
  for (const target of targets) await rmWithRetry(target);
  if (!purge) {
    log(`App data kept at ${dataDirs.join(", ")} (pass --purge-data to remove it).`);
    return;
  }
  for (const dir of dataDirs) await rmWithRetry(dir);
  log(`Removed app data: ${dataDirs.join(", ")}`);
};

export const uninstallDesktopApp = async (
  meta: DesktopChannelMeta,
  platform: DesktopPlatform,
  options: InstallOptions,
): Promise<void> => {
  if (platform === "windows") return uninstallWindows(meta, options);

  if (platform === "macos") {
    const paths = macPaths(meta, options.installDir);
    await removeLocal([paths.appPath], paths.dataDirs, options.purgeData);
    log(`Uninstalled ${meta.productName} from ${paths.appPath}`);
    return;
  }

  const paths = linuxPaths(meta, options.installDir);
  await removeLocal([paths.appImage, paths.desktopEntry], paths.dataDirs, options.purgeData);
  log(`Uninstalled ${meta.productName} from ${paths.appImage}`);
};
