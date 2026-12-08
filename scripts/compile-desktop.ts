import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  log,
  replaceDirCleanly,
  REPO_ARTIFACTS_DIR,
  rmWithRetry,
} from "./compile-desktop-shared.ts";
import {
  installWindowsBundle,
  resolveWindowsInstallPaths,
  uninstallWindows,
} from "./compile-desktop-win.ts";
import {
  DESKTOP_CHANNEL_META,
  DESKTOP_COMPILE_USAGE,
  parseDesktopCompileArgs,
  type DesktopChannelMeta,
  type DesktopCompileOptions,
} from "./desktop-compile-args.ts";
import { buildDesktopBundle } from "./desktop-bundle.ts";
import { assertWindowsReleaseArtifacts } from "./desktop-win-artifacts.ts";
import { isWindowsDesktopTarget, isWslHost, toWindowsPath } from "./desktop-wsl.ts";

const copyArtifactsToRepo = (sourceArtifactsDir: string): readonly string[] => {
  if (!NodeFS.existsSync(sourceArtifactsDir)) return [];
  const entries = NodeFS.readdirSync(sourceArtifactsDir);
  if (entries.length === 0) return [];
  NodeFS.mkdirSync(REPO_ARTIFACTS_DIR, { recursive: true });
  const copied: string[] = [];
  for (const entry of entries) {
    const src = NodePath.join(sourceArtifactsDir, entry);
    const dest = NodePath.join(REPO_ARTIFACTS_DIR, entry);
    NodeFS.cpSync(src, dest, { recursive: true, force: true });
    copied.push(dest);
  }
  return copied;
};

const compileAndInstallWindows = async (
  meta: DesktopChannelMeta,
  options: DesktopCompileOptions,
): Promise<void> => {
  const paths = options.install ? await resolveWindowsInstallPaths(meta, options.installDir) : null;
  const { bundleDir: builtBundleDir, artifactsDir } = await buildDesktopBundle(meta);
  if (process.platform === "win32") {
    assertWindowsReleaseArtifacts(meta.env, artifactsDir);
  }
  const copiedArtifacts = isWslHost() ? copyArtifactsToRepo(artifactsDir) : [];

  if (paths === null) {
    const builtWinPath = await toWindowsPath(builtBundleDir);
    log(`\nCompiled ${meta.displayName} (${options.env}):`);
    log(`  Bundle: ${builtWinPath}`);
    if (copiedArtifacts.length > 0) {
      log(`  Artifacts: ${REPO_ARTIFACTS_DIR}`);
    }
    return;
  }

  await installWindowsBundle(meta, options, { paths, builtBundleDir, copiedArtifacts });
};

const compileAndInstallUnix = async (
  meta: DesktopChannelMeta,
  options: DesktopCompileOptions,
): Promise<void> => {
  const isMac = process.platform === "darwin";
  const defaultInstallDir = isMac
    ? NodePath.join(NodeOS.homedir(), "Applications", `${meta.displayName}.app`)
    : NodePath.join(NodeOS.homedir(), ".local/share/scuttle", meta.unixFolderName);
  const installDir = options.installDir ?? defaultInstallDir;

  if (options.uninstall) {
    await rmWithRetry(installDir);
    if (!isMac) {
      const desktopEntry = NodePath.join(
        NodeOS.homedir(),
        ".local/share/applications",
        `${meta.identifier}.desktop`,
      );
      if (NodeFS.existsSync(desktopEntry)) {
        NodeFS.rmSync(desktopEntry, { force: true });
      }
    }
    log(`Uninstalled ${meta.displayName} from ${installDir}`);
    return;
  }

  const { bundleDir: builtBundleDir } = await buildDesktopBundle(meta);

  if (!options.install) {
    log(`\nCompiled ${meta.displayName} (${options.env}): ${builtBundleDir}`);
    return;
  }

  const wasInstalled = NodeFS.existsSync(installDir);
  await replaceDirCleanly(builtBundleDir, installDir);

  if (!isMac && options.shortcut) {
    const applicationsDir = NodePath.join(NodeOS.homedir(), ".local/share/applications");
    NodeFS.mkdirSync(applicationsDir, { recursive: true });
    const launcherPath = NodePath.join(installDir, "bin/launcher");
    const desktopEntry = `[Desktop Entry]
Type=Application
Name=${meta.displayName}
Exec="${launcherPath}"
Terminal=false
Categories=Development;
`;
    NodeFS.writeFileSync(
      NodePath.join(applicationsDir, `${meta.identifier}.desktop`),
      desktopEntry,
    );
  }

  log(`\n${meta.displayName} ${wasInstalled ? "updated" : "installed"}: ${installDir}`);
  if (options.launch) {
    const launchCmd = isMac ? ["open", installDir] : [NodePath.join(installDir, "bin/launcher")];
    Bun.spawn(launchCmd, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).unref();
  }
};

const main = async (): Promise<void> => {
  const options = parseDesktopCompileArgs(process.argv.slice(2));
  if (options.help) {
    log(DESKTOP_COMPILE_USAGE);
    return;
  }
  const meta = DESKTOP_CHANNEL_META[options.env];
  if (isWindowsDesktopTarget()) {
    if (options.uninstall) {
      await uninstallWindows(meta, options);
      return;
    }
    await compileAndInstallWindows(meta, options);
    return;
  }
  await compileAndInstallUnix(meta, options);
};

await main();
