import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  log,
  DESKTOP_DIR,
  replaceDirCleanly,
  REPO_ARTIFACTS_DIR,
  REPO_ROOT,
  rmWithRetry,
  runChecked,
} from "./compile-desktop-shared.ts";
import {
  installWindowsBundle,
  resolveWindowsInstallPaths,
  uninstallWindows,
} from "./compile-desktop-win.ts";
import {
  DESKTOP_CHANNEL_META,
  DESKTOP_COMPILE_USAGE,
  getExpectedBundleFolderName,
  parseDesktopCompileArgs,
  type DesktopChannelMeta,
  type DesktopCompileEnv,
  type DesktopCompileOptions,
} from "./desktop-compile-args.ts";
import { isWindowsDesktopTarget, isWslHost, toHostFsPath, toWindowsPath } from "./desktop-wsl.ts";

const DESKTOP_ASSETS_DIR = NodePath.join(DESKTOP_DIR, "assets");
const WEB_DIST_DIR = NodePath.join(REPO_ROOT, "apps/web/dist");
const VENDORED_SKILLS_DIR = NodePath.join(REPO_ROOT, "vendor/astack/skills");

const buildWebAndServerBundle = async (
  serverBundleOutDir: string | null,
  wslServerOutDir: string | null,
): Promise<void> => {
  log("Building @scuttle/web...");
  await runChecked(["bun", "--filter", "@scuttle/web", "build"], { cwd: REPO_ROOT });
  if (!NodeFS.existsSync(NodePath.join(WEB_DIST_DIR, "index.html"))) {
    throw new Error(`Expected built web assets at ${WEB_DIST_DIR}/index.html.`);
  }

  if (serverBundleOutDir !== null) {
    log("Bundling @scuttle/server for desktop...");
    NodeFS.mkdirSync(serverBundleOutDir, { recursive: true });
    const outfile = NodePath.join(serverBundleOutDir, "server.mjs");
    await runChecked(
      [
        "bun",
        "build",
        "apps/server/src/server.ts",
        "--target=bun",
        "--format=esm",
        `--outfile=${outfile}`,
      ],
      { cwd: REPO_ROOT },
    );
    NodeFS.writeFileSync(
      NodePath.join(serverBundleOutDir, "package.json"),
      JSON.stringify(
        {
          name: "@scuttle/server",
          version: "0.1.0",
          type: "module",
          exports: { "./server": "./server.mjs" },
        },
        null,
        2,
      ),
    );
  }

  if (wslServerOutDir !== null) {
    log("Bundling @scuttle/server entrypoint for WSL...");
    NodeFS.mkdirSync(wslServerOutDir, { recursive: true });
    await runChecked(
      [
        "bun",
        "build",
        "apps/server/src/main.ts",
        "--target=bun",
        "--format=esm",
        `--outfile=${NodePath.join(wslServerOutDir, "server.mjs")}`,
      ],
      { cwd: REPO_ROOT },
    );
  }
};

const resolveWindowsIconRelPath = (assetsDir: string): string | null => {
  for (const rel of ["icon.ico", "icon.iconset/icon_256x256.png"]) {
    if (NodeFS.existsSync(NodePath.join(assetsDir, rel))) {
      return `assets/${rel}`;
    }
  }
  return null;
};

const renderStagedElectrobunConfig = (
  meta: DesktopChannelMeta,
  options: {
    readonly hasSkills: boolean;
    readonly winIconRelPath: string | null;
    readonly defaultWslDistro?: string | null;
  },
): string => {
  const copyEntries: Record<string, string> = {
    "web-dist": "views/mainview",
    "wsl-server": "wsl-server",
    ...(options.hasSkills ? { "astack/skills": "astack/skills" } : {}),
  };
  const runtimeEntries: Record<string, string> = {
    scuttleChannel: meta.env,
    ...(options.defaultWslDistro ? { scuttleDefaultWslDistro: options.defaultWslDistro } : {}),
  };
  const winBlock =
    options.winIconRelPath !== null
      ? `,\n    win: {\n      icon: ${JSON.stringify(options.winIconRelPath)},\n    }`
      : "";
  return `export default {
  app: {
    name: ${JSON.stringify(meta.displayName)},
    identifier: ${JSON.stringify(meta.identifier)},
    version: ${JSON.stringify(meta.version)},
  },
  build: {
    bun: {
      entrypoint: "src/bun/index.ts",
    },
    copy: ${JSON.stringify(copyEntries, null, 6)}${winBlock}
  },
  runtime: ${JSON.stringify(runtimeEntries, null, 4)},
  release: {
    generatePatch: false,
  },
};
`;
};

const syncWslCompileStage = async (
  stageDir: string,
  meta: DesktopChannelMeta,
): Promise<{ readonly hasSkills: boolean; readonly winIconRelPath: string | null }> => {
  const bootstrapLink = NodePath.join(DESKTOP_DIR, "node_modules/electrobun");
  if (!NodeFS.existsSync(bootstrapLink)) {
    throw new Error("Missing apps/desktop/node_modules/electrobun. Run `bun install` first.");
  }
  const bootstrapSrc = NodeFS.realpathSync(bootstrapLink);
  const hasSkills = NodeFS.existsSync(VENDORED_SKILLS_DIR);
  const winIconRelPath = resolveWindowsIconRelPath(DESKTOP_ASSETS_DIR);

  const stageBunDir = NodePath.join(stageDir, "src/bun");
  await rmWithRetry(stageBunDir);
  NodeFS.mkdirSync(NodePath.join(stageDir, "bootstrap"), { recursive: true });

  NodeFS.cpSync(bootstrapSrc, NodePath.join(stageDir, "bootstrap"), {
    recursive: true,
    force: true,
    dereference: true,
  });
  NodeFS.copyFileSync(
    NodePath.join(DESKTOP_DIR, "hutch.config.ts"),
    NodePath.join(stageDir, "hutch.config.ts"),
  );
  NodeFS.cpSync(NodePath.join(DESKTOP_DIR, "src/bun"), stageBunDir, {
    recursive: true,
    force: true,
  });

  const stageAssetsDir = NodePath.join(stageDir, "assets");
  await rmWithRetry(stageAssetsDir);
  if (winIconRelPath !== null) {
    NodeFS.cpSync(DESKTOP_ASSETS_DIR, stageAssetsDir, { recursive: true, force: true });
  }

  const stageWebDist = NodePath.join(stageDir, "web-dist");
  await rmWithRetry(stageWebDist);
  NodeFS.cpSync(WEB_DIST_DIR, stageWebDist, { recursive: true, force: true });

  const stageAstackDir = NodePath.join(stageDir, "astack");
  await rmWithRetry(stageAstackDir);
  if (hasSkills) {
    NodeFS.cpSync(VENDORED_SKILLS_DIR, NodePath.join(stageAstackDir, "skills"), {
      recursive: true,
      force: true,
    });
  }

  const defaultWslDistro = isWslHost() ? process.env.WSL_DISTRO_NAME?.trim() || null : null;
  await rmWithRetry(NodePath.join(stageDir, "artifacts"));
  NodeFS.writeFileSync(
    NodePath.join(stageDir, "electrobun.config.ts"),
    renderStagedElectrobunConfig(meta, { hasSkills, winIconRelPath, defaultWslDistro }),
  );

  return { hasSkills, winIconRelPath };
};

const findBuiltBundleDir = (
  buildRootDir: string,
  env: DesktopCompileEnv,
  platform: "win" | "linux" | "macos",
  displayName: string,
): string => {
  if (!NodeFS.existsSync(buildRootDir)) {
    throw new Error(`Electrobun build output directory not found: ${buildRootDir}`);
  }
  const envPrefix = `${env}-${platform}-`;
  const archDirName = NodeFS.readdirSync(buildRootDir).find((entry) => entry.startsWith(envPrefix));
  if (archDirName === undefined) {
    throw new Error(`No "${envPrefix}*" build folder found under ${buildRootDir}.`);
  }
  const archDir = NodePath.join(buildRootDir, archDirName);
  const expectedName = getExpectedBundleFolderName(displayName, env, platform);
  const expectedPath = NodePath.join(archDir, expectedName);
  if (NodeFS.existsSync(expectedPath)) {
    return expectedPath;
  }

  const sentinel =
    platform === "win"
      ? "bin/launcher.exe"
      : platform === "linux"
        ? "bin/launcher"
        : "Contents/Info.plist";
  for (const entry of NodeFS.readdirSync(archDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = NodePath.join(archDir, entry.name);
    if (NodeFS.existsSync(NodePath.join(candidate, sentinel))) {
      return candidate;
    }
  }
  throw new Error(`Could not locate compiled app bundle under ${archDir}.`);
};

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
  const paths = await resolveWindowsInstallPaths(meta, options.installDir);
  const runningInWsl = isWslHost();

  let builtBundleDir: string;
  let sourceArtifactsDir: string;

  if (runningInWsl) {
    const stageWinDir = `${paths.winEnv.localAppDataWin}\\Scuttle\\desktop-compile`;
    const stageFsDir = await toHostFsPath(stageWinDir);
    await buildWebAndServerBundle(
      NodePath.join(stageFsDir, "node_modules/@scuttle/server"),
      NodePath.join(stageFsDir, "wsl-server"),
    );
    await syncWslCompileStage(stageFsDir, meta);
    log(`Compiling ${meta.displayName} (${options.env}) on Windows via Electrobun...`);
    await runChecked(
      [
        paths.winEnv.nodeExeExecPath,
        "bootstrap\\bin\\electrobun.cjs",
        "build",
        `--env=${options.env}`,
      ],
      { cwd: stageFsDir },
    );
    builtBundleDir = findBuiltBundleDir(
      NodePath.join(stageFsDir, "build"),
      options.env,
      "win",
      meta.displayName,
    );
    sourceArtifactsDir = NodePath.join(stageFsDir, "artifacts");
  } else {
    await buildWebAndServerBundle(null, NodePath.join(DESKTOP_DIR, "wsl-server"));
    log(`Compiling ${meta.displayName} (${options.env}) via Electrobun...`);
    await runChecked(["bun", "--filter", "@scuttle/desktop", "build", `--env=${options.env}`], {
      cwd: REPO_ROOT,
    });
    builtBundleDir = findBuiltBundleDir(
      NodePath.join(DESKTOP_DIR, "build"),
      options.env,
      "win",
      "Scuttle",
    );
    sourceArtifactsDir = REPO_ARTIFACTS_DIR;
  }

  const copiedArtifacts = runningInWsl ? copyArtifactsToRepo(sourceArtifactsDir) : [];

  if (!options.install) {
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

  await buildWebAndServerBundle(null, NodePath.join(DESKTOP_DIR, "wsl-server"));
  log(`Compiling ${meta.displayName} (${options.env}) via Electrobun...`);
  await runChecked(["bun", "--filter", "@scuttle/desktop", "build", `--env=${options.env}`], {
    cwd: REPO_ROOT,
  });

  const builtBundleDir = findBuiltBundleDir(
    NodePath.join(DESKTOP_DIR, "build"),
    options.env,
    isMac ? "macos" : "linux",
    "Scuttle",
  );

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
