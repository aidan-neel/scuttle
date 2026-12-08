import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DESKTOP_DIR, log, REPO_ROOT, rmWithRetry, runChecked } from "./compile-desktop-shared.ts";
import {
  getExpectedBundleFolderName,
  type DesktopChannelMeta,
  type DesktopCompileEnv,
} from "./desktop-compile-args.ts";
import { macSigningEnv } from "./desktop-macos.ts";
import {
  buildWebInto,
  bundleDesktopMainEntry,
  bundleServerEntrypoint,
  stageDesktopWebDist,
  withPrivateTempDir,
} from "./desktop-payload.ts";
import { isWslHost, readWindowsHostEnv, toHostFsPath } from "./desktop-wsl.ts";

const DESKTOP_ASSETS_DIR = NodePath.join(DESKTOP_DIR, "assets");
const VENDORED_SKILLS_DIR = NodePath.join(REPO_ROOT, "vendor/astack/skills");

type BundlePlatform = "win" | "linux" | "macos";

interface BuiltDesktopBundle {
  readonly bundleDir: string;
  readonly artifactsDir: string;
}

const resolveWindowsIconRelPath = (assetsDir: string): string | null => {
  for (const rel of ["icon.ico", "icon.iconset/icon_256x256.png"]) {
    if (NodeFS.existsSync(NodePath.join(assetsDir, rel))) {
      return `assets/${rel}`;
    }
  }
  return null;
};

const STABLE_RELEASE_BASE_URL = "https://github.com/aidan-neel/scuttle/releases/latest/download";

export const renderStagedElectrobunConfig = (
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
    scuttleVersion: meta.version,
    ...(options.defaultWslDistro ? { scuttleDefaultWslDistro: options.defaultWslDistro } : {}),
  };
  const baseUrlLine =
    meta.env === "stable" ? `\n    baseUrl: ${JSON.stringify(STABLE_RELEASE_BASE_URL)},` : "";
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
      entrypoint: "src/bun/index.js",
    },
    copy: ${JSON.stringify(copyEntries, null, 6)}${winBlock}
  },
  runtime: ${JSON.stringify(runtimeEntries, null, 4)},
  release: {${baseUrlLine}
    generatePatch: false,
  },
};
`;
};

const syncWslCompileStage = async (stageDir: string, meta: DesktopChannelMeta): Promise<void> => {
  const bootstrapLink = NodePath.join(DESKTOP_DIR, "node_modules/electrobun");
  if (!NodeFS.existsSync(bootstrapLink)) {
    throw new Error("Missing apps/desktop/node_modules/electrobun. Run `bun install` first.");
  }
  const bootstrapSrc = NodeFS.realpathSync(bootstrapLink);
  const hasSkills = NodeFS.existsSync(VENDORED_SKILLS_DIR);
  const winIconRelPath = resolveWindowsIconRelPath(DESKTOP_ASSETS_DIR);

  await rmWithRetry(NodePath.join(stageDir, "src"));
  await rmWithRetry(NodePath.join(stageDir, "node_modules"));
  await bundleDesktopMainEntry("index.ts", NodePath.join(stageDir, "src/bun/index.js"));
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

  const stageAssetsDir = NodePath.join(stageDir, "assets");
  await rmWithRetry(stageAssetsDir);
  if (winIconRelPath !== null) {
    NodeFS.cpSync(DESKTOP_ASSETS_DIR, stageAssetsDir, { recursive: true, force: true });
  }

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
};

const findBuiltBundleDir = (
  buildRootDir: string,
  env: DesktopCompileEnv,
  platform: BundlePlatform,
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

// A bundle left by an earlier compile must never pass for the output of this one.
const removeStaleBuild = async (
  buildRootDir: string,
  env: DesktopCompileEnv,
  platform: BundlePlatform,
): Promise<void> => {
  if (!NodeFS.existsSync(buildRootDir)) return;
  for (const entry of NodeFS.readdirSync(buildRootDir)) {
    if (entry.startsWith(`${env}-${platform}-`)) {
      await rmWithRetry(NodePath.join(buildRootDir, entry));
    }
  }
};

const buildWindowsBundleFromWsl = async (
  meta: DesktopChannelMeta,
  stageDirOverride: string | undefined,
): Promise<BuiltDesktopBundle> => {
  const winEnv = await readWindowsHostEnv();
  const stageDir =
    stageDirOverride ?? (await toHostFsPath(`${winEnv.localAppDataWin}\\Scuttle\\desktop-compile`));
  NodeFS.mkdirSync(stageDir, { recursive: true });
  await stageDesktopWebDist(NodePath.join(stageDir, "web-dist"));
  await bundleServerEntrypoint(NodePath.join(stageDir, "wsl-server"));
  await syncWslCompileStage(stageDir, meta);
  const buildRootDir = NodePath.join(stageDir, "build");
  await removeStaleBuild(buildRootDir, meta.env, "win");
  log(`Compiling ${meta.displayName} (${meta.env}) on Windows via Electrobun...`);
  await runChecked(
    [winEnv.nodeExeExecPath, "bootstrap\\bin\\electrobun.cjs", "build", `--env=${meta.env}`],
    { cwd: stageDir },
  );
  return {
    bundleDir: findBuiltBundleDir(buildRootDir, meta.env, "win", meta.displayName),
    artifactsDir: NodePath.join(stageDir, "artifacts"),
  };
};

const buildNativeBundle = (meta: DesktopChannelMeta): Promise<BuiltDesktopBundle> =>
  withPrivateTempDir("scuttle-desktop-payload-", async (payloadDir) => {
    const platform: BundlePlatform =
      process.platform === "win32" ? "win" : process.platform === "darwin" ? "macos" : "linux";
    await buildWebInto(NodePath.join(payloadDir, "web-dist"));
    await bundleServerEntrypoint(NodePath.join(payloadDir, "wsl-server"));
    const buildRootDir = NodePath.join(DESKTOP_DIR, "build");
    await removeStaleBuild(buildRootDir, meta.env, platform);
    log(`Compiling ${meta.displayName} (${meta.env}) via Electrobun...`);
    await runChecked(["bun", "run", "build", `--env=${meta.env}`], {
      cwd: DESKTOP_DIR,
      env: {
        ...process.env,
        ...macSigningEnv(process.platform, process.env),
        SCUTTLE_DESKTOP_PAYLOAD_DIR: payloadDir,
      },
    });
    return {
      bundleDir: findBuiltBundleDir(buildRootDir, meta.env, platform, "Scuttle"),
      artifactsDir: NodePath.join(DESKTOP_DIR, "artifacts"),
    };
  });

export const buildDesktopBundle = (
  meta: DesktopChannelMeta,
  options: { readonly wslStageDir?: string } = {},
): Promise<BuiltDesktopBundle> =>
  isWslHost() ? buildWindowsBundleFromWsl(meta, options.wslStageDir) : buildNativeBundle(meta);
