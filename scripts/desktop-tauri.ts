import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DESKTOP_DIR, log, REPO_ROOT, rmWithRetry, runChecked } from "./compile-desktop-shared.ts";
import type { DesktopChannelMeta } from "./desktop-compile-args.ts";
import { tauriIconConfig } from "./desktop-icon-flavors.ts";
import {
  buildWebInto,
  bundleServerEntrypoint,
  bundleServerEntrypointForWindowsFromWsl,
} from "./desktop-payload.ts";
import {
  capture,
  isWslHost,
  readWindowsHostEnv,
  toHostFsPath,
  windowsBunCommand,
  withWslEnv,
} from "./desktop-wsl.ts";

export type DesktopPlatform = "windows" | "macos" | "linux";

export const TAURI_DIR_REL = "apps/desktop/src-tauri";
export const BUNDLE_CONFIG_FILE = "tauri.staged.conf.json";
export const SIDECAR_NAME = "scuttle-bun";

const VENDORED_SKILLS_DIR = NodePath.join(REPO_ROOT, "vendor/astack/skills");
const SIGNING_KEYS = ["TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"];

export const BUNDLE_TARGETS: Readonly<Record<DesktopPlatform, readonly string[]>> = {
  windows: ["nsis"],
  macos: ["app", "dmg"],
  linux: ["appimage", "deb"],
};

interface ReleaseArtifactRule {
  readonly dir: string;
  readonly pattern: RegExp;
}

export const RELEASE_ARTIFACT_RULES: Readonly<
  Record<DesktopPlatform, readonly ReleaseArtifactRule[]>
> = {
  windows: [{ dir: "nsis", pattern: /-setup\.exe(?:\.sig)?$/ }],
  macos: [
    { dir: "dmg", pattern: /\.dmg$/ },
    { dir: "macos", pattern: /\.app\.tar\.gz(?:\.sig)?$/ },
  ],
  linux: [
    { dir: "appimage", pattern: /\.AppImage(?:\.sig)?$/ },
    { dir: "deb", pattern: /\.deb(?:\.sig)?$/ },
  ],
};

export interface TauriBuild {
  readonly platform: DesktopPlatform;
  readonly bundleRoot: string;
  readonly artifacts: readonly string[];
}

export const platformOf = (nodePlatform: NodeJS.Platform): DesktopPlatform =>
  nodePlatform === "win32" ? "windows" : nodePlatform === "darwin" ? "macos" : "linux";

export const parseRustHostTriple = (rustcVersionVerbose: string): string => {
  const host = /^host:\s*(\S+)\s*$/m.exec(rustcVersionVerbose)?.[1];
  if (host === undefined) {
    throw new Error("`rustc -vV` printed no host triple. Run `rustup toolchain install` first.");
  }
  return host;
};

export const sidecarFileName = (triple: string): string =>
  `${SIDECAR_NAME}-${triple}${triple.includes("-windows-") ? ".exe" : ""}`;

// The overlay is merged into tauri.conf.json with JSON merge patch, so null deletes a key.
export const renderBundleConfig = (
  meta: DesktopChannelMeta,
  options: { readonly updaterArtifacts: boolean },
) => ({
  productName: meta.productName,
  version: meta.version,
  identifier: meta.identifier,
  build: { beforeBuildCommand: null },
  bundle: {
    active: true,
    createUpdaterArtifacts: options.updaterArtifacts,
    externalBin: [`binaries/${SIDECAR_NAME}`],
    resources: {
      "resources/server/": "server/",
      "resources/web/": "web/",
      "resources/astack/": "astack/",
    },
    ...(meta.env === "dev" ? tauriIconConfig("dev") : {}),
  },
});

// The dev servers already run, so Tauri points at Vite instead of starting its own command.
export const renderDevConfig = (devUrl: string) => ({
  build: { devUrl, beforeDevCommand: null },
  bundle: { icon: tauriIconConfig("dev-server").icon },
});

export const tauriSigningEnv = (
  platform: DesktopPlatform,
  env: Readonly<Record<string, string | undefined>>,
  updaterArtifacts: boolean,
): Record<string, string> => {
  if (updaterArtifacts && (env.TAURI_SIGNING_PRIVATE_KEY?.trim() ?? "") === "") {
    throw new Error(
      "--updater-artifacts signs the updater bundles and needs TAURI_SIGNING_PRIVATE_KEY. Set it, or drop the flag for a local build.",
    );
  }
  const identity = env.APPLE_SIGNING_IDENTITY?.trim() ?? "";
  return platform === "macos" && identity === "" ? { APPLE_SIGNING_IDENTITY: "-" } : {};
};

export const selectReleaseArtifacts = (
  platform: DesktopPlatform,
  listDir: (dir: string) => readonly string[],
): readonly string[] =>
  RELEASE_ARTIFACT_RULES[platform].flatMap((rule) =>
    listDir(rule.dir)
      .filter((name) => rule.pattern.test(name))
      .toSorted()
      .map((name) => `${rule.dir}/${name}`),
  );

export const tauriBuildArgs = (platform: DesktopPlatform): readonly string[] => [
  "build",
  "--config",
  `src-tauri/${BUNDLE_CONFIG_FILE}`,
  "--bundles",
  BUNDLE_TARGETS[platform].join(","),
];

const stagePayload = async (
  tauriDir: string,
  bunExecutable: string,
  triple: string,
  meta: DesktopChannelMeta,
) => {
  if (!NodeFS.existsSync(VENDORED_SKILLS_DIR)) {
    throw new Error(`Missing ${VENDORED_SKILLS_DIR}. Run \`sh scripts/sync-astack.sh\` first.`);
  }
  const resourcesDir = NodePath.join(tauriDir, "resources");
  const binariesDir = NodePath.join(tauriDir, "binaries");
  for (const dir of [resourcesDir, binariesDir]) {
    await rmWithRetry(dir);
    NodeFS.mkdirSync(dir, { recursive: true });
  }

  await buildWebInto(NodePath.join(resourcesDir, "web"));
  const serverDir = NodePath.join(resourcesDir, "server");
  if (triple.includes("-windows-") && process.platform !== "win32") {
    await bundleServerEntrypointForWindowsFromWsl(serverDir, meta, runChecked);
  } else {
    await bundleServerEntrypoint(serverDir, meta, runChecked);
  }
  NodeFS.cpSync(VENDORED_SKILLS_DIR, NodePath.join(resourcesDir, "astack/skills"), {
    recursive: true,
  });

  const sidecar = NodePath.join(binariesDir, sidecarFileName(triple));
  NodeFS.copyFileSync(bunExecutable, sidecar);
  NodeFS.chmodSync(sidecar, 0o755);
};

const writeBundleConfig = (tauriDir: string, meta: DesktopChannelMeta, updater: boolean) => {
  const config = renderBundleConfig(meta, { updaterArtifacts: updater });
  NodeFS.writeFileSync(
    NodePath.join(tauriDir, BUNDLE_CONFIG_FILE),
    `${JSON.stringify(config, null, 2)}\n`,
  );
};

// A bundle left by an earlier build must never pass for the output of this one.
const clearBundleRoots = async (candidates: readonly string[]) => {
  for (const candidate of candidates) await rmWithRetry(candidate);
};

const collectBuild = (platform: DesktopPlatform, candidates: readonly string[]): TauriBuild => {
  const bundleRoot = candidates.find((candidate) => NodeFS.existsSync(candidate));
  if (bundleRoot === undefined) {
    throw new Error(`Tauri finished without a bundle folder. Looked in ${candidates.join(", ")}.`);
  }
  const listDir = (dir: string) => {
    const path = NodePath.join(bundleRoot, dir);
    return NodeFS.existsSync(path) ? NodeFS.readdirSync(path) : [];
  };
  const artifacts = selectReleaseArtifacts(platform, listDir).map((rel) =>
    NodePath.join(bundleRoot, rel),
  );
  if (artifacts.length === 0) {
    throw new Error(`Tauri wrote no ${platform} installer under ${bundleRoot}.`);
  }
  return { platform, bundleRoot, artifacts };
};

const bundleRootCandidates = (workspaceRoot: string, tauriDir: string, targetDir?: string) =>
  [
    ...new Set([
      ...(targetDir === undefined ? [] : [NodePath.resolve(workspaceRoot, targetDir)]),
      NodePath.join(workspaceRoot, "target"),
      NodePath.join(tauriDir, "target"),
    ]),
  ].map((dir) => NodePath.join(dir, "release/bundle"));

const buildNative = async (meta: DesktopChannelMeta, updater: boolean): Promise<TauriBuild> => {
  const platform = platformOf(process.platform);
  const signingEnv = tauriSigningEnv(platform, process.env, updater);
  const tauriDir = NodePath.join(REPO_ROOT, TAURI_DIR_REL);
  const rustc = await capture(["rustc", "-vV"], tauriDir);
  if (rustc.exitCode !== 0) throw new Error(`rustc -vV failed: ${rustc.stderr}`);

  await stagePayload(tauriDir, process.execPath, parseRustHostTriple(rustc.stdout), meta);
  writeBundleConfig(tauriDir, meta, updater);
  const candidates = bundleRootCandidates(REPO_ROOT, tauriDir, process.env.CARGO_TARGET_DIR);
  await clearBundleRoots(candidates);

  log(`Building ${meta.productName} ${meta.version} with Tauri (${BUNDLE_TARGETS[platform]})...`);
  await runChecked(["bun", "run", "tauri", ...tauriBuildArgs(platform)], {
    cwd: DESKTOP_DIR,
    env: { ...process.env, ...signingEnv },
  });

  return collectBuild(platform, candidates);
};

export const WSL_MIRROR_SOURCES = [
  "Cargo.toml",
  "Cargo.lock",
  "rust-toolchain.toml",
  "crates",
  "apps/desktop/boot",
  TAURI_DIR_REL,
] as const;
const STAGED_ONLY = new Set(["target", "binaries", "resources", BUNDLE_CONFIG_FILE]);

// Keeps the stage's cargo target folder so each WSL build is incremental.
const removeStaleSources = async (target: string) => {
  if (!NodeFS.existsSync(target) || !NodeFS.statSync(target).isDirectory()) {
    await rmWithRetry(target);
    return;
  }
  for (const entry of NodeFS.readdirSync(target)) {
    if (entry !== "target") await rmWithRetry(NodePath.join(target, entry));
  }
};

export const mirrorCrateSources = async (stageRoot: string) => {
  for (const rel of WSL_MIRROR_SOURCES) {
    const source = NodePath.join(REPO_ROOT, rel);
    if (!NodeFS.existsSync(source)) continue;

    const target = NodePath.join(stageRoot, rel);
    await removeStaleSources(target);
    NodeFS.cpSync(source, target, {
      recursive: true,
      filter: (from) => !STAGED_ONLY.has(NodePath.basename(from)),
    });
  }
};

export const tauriCliSpec = (): string => {
  const manifest: unknown = JSON.parse(
    NodeFS.readFileSync(NodePath.join(DESKTOP_DIR, "package.json"), "utf8"),
  );
  const devDependencies =
    typeof manifest === "object" && manifest !== null && "devDependencies" in manifest
      ? manifest.devDependencies
      : null;
  const version =
    typeof devDependencies === "object" && devDependencies !== null
      ? Object.entries(devDependencies).find(([name]) => name === "@tauri-apps/cli")?.[1]
      : undefined;
  return `@tauri-apps/cli@${typeof version === "string" ? version : "2"}`;
};

// Tauri cannot cross-compile a Windows app from Linux, so WSL mirrors the crate onto the
// Windows drive and runs the Windows bun and cargo there.
const buildFromWsl = async (meta: DesktopChannelMeta, updater: boolean): Promise<TauriBuild> => {
  tauriSigningEnv("windows", process.env, updater);
  const win = await readWindowsHostEnv();
  const stageRoot = await toHostFsPath(`${win.localAppDataWin}\\Scuttle\\desktop-compile`);
  NodeFS.mkdirSync(stageRoot, { recursive: true });
  await mirrorCrateSources(stageRoot);

  const tauriDir = NodePath.join(stageRoot, TAURI_DIR_REL);
  const rustc = await capture([win.rustcExeExecPath, "-vV"], tauriDir);
  if (rustc.exitCode !== 0) {
    throw new Error(
      `Windows rustc -vV failed (${rustc.exitCode}): ${rustc.stderr || rustc.stdout}`,
    );
  }
  const triple = parseRustHostTriple(rustc.stdout);
  await stagePayload(tauriDir, win.bunExeExecPath, triple, meta);
  writeBundleConfig(tauriDir, meta, updater);
  const candidates = bundleRootCandidates(stageRoot, tauriDir);
  await clearBundleRoots(candidates);

  log(`Building ${meta.productName} ${meta.version} on Windows with Tauri (NSIS)...`);
  await runChecked(windowsBunCommand(win, ["x", tauriCliSpec(), ...tauriBuildArgs("windows")]), {
    cwd: NodePath.dirname(tauriDir),
    env: updater ? withWslEnv(SIGNING_KEYS) : process.env,
  });

  return collectBuild("windows", candidates);
};

export const buildDesktopApp = (
  meta: DesktopChannelMeta,
  options: { readonly updaterArtifacts: boolean },
): Promise<TauriBuild> =>
  isWslHost()
    ? buildFromWsl(meta, options.updaterArtifacts)
    : buildNative(meta, options.updaterArtifacts);

export const findBuildArtifact = (build: TauriBuild, pattern: RegExp): string => {
  const match = build.artifacts.find((path) => pattern.test(NodePath.basename(path)));
  if (match === undefined) {
    const names = build.artifacts.map((path) => NodePath.basename(path)).join(", ");
    throw new Error(`No build artifact matches ${pattern} (found ${names}).`);
  }
  return match;
};
