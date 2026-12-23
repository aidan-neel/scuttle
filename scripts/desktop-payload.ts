import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { log, REPO_ROOT, rmWithRetry, runChecked } from "./compile-desktop-shared.ts";
import type { DesktopChannelMeta } from "./desktop-compile-args.ts";
import { stageSpeechRuntime } from "./desktop-speech.ts";

export type RunCommand = (
  cmd: readonly string[],
  options: { readonly cwd: string },
) => Promise<void>;

const WEB_DIR = NodePath.join(REPO_ROOT, "apps/web");

export const withPrivateTempDir = async <T>(
  prefix: string,
  use: (dir: string) => Promise<T>,
): Promise<T> => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  try {
    return await use(dir);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
};

const recreateDir = (dir: string) => {
  NodeFS.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  NodeFS.mkdirSync(dir, { recursive: true });
};

const STAGED_RESOURCE_NAMES = ["web", "server", "astack"] as const;

// Tauri merges resources into the cargo release folder on every build, so old hashed chunks
// survive unless the destination folders are wiped before staging.
export const cleanStaleTargetResources = async (tauriDir: string): Promise<void> => {
  const workspaceRoot = NodePath.resolve(tauriDir, "../../..");
  const cargoTarget = process.env.CARGO_TARGET_DIR?.trim();
  const targets = [
    ...(cargoTarget ? [NodePath.resolve(cargoTarget)] : []),
    NodePath.join(workspaceRoot, "target"),
    NodePath.join(tauriDir, "target"),
  ];
  const releaseDirs = [...new Set(targets.map((target) => NodePath.join(target, "release")))];
  for (const releaseDir of releaseDirs) {
    for (const name of STAGED_RESOURCE_NAMES) {
      await rmWithRetry(NodePath.join(releaseDir, name));
    }
  }
};

// apps/web/dist is shared: `bun run preview` and other builds empty it at any time,
// so a desktop compile that reads it can lose files halfway through the copy.
export const buildWebInto = async (outDir: string, run: RunCommand = runChecked): Promise<void> => {
  log("Building @scuttle/web...");
  recreateDir(outDir);
  if (
    NodePath.basename(outDir) === "web" &&
    NodePath.basename(NodePath.dirname(outDir)) === "resources"
  ) {
    await cleanStaleTargetResources(NodePath.dirname(NodePath.dirname(outDir)));
  }
  await run(["bun", "run", "build", "--outDir", outDir, "--emptyOutDir"], { cwd: WEB_DIR });
  if (!NodeFS.existsSync(NodePath.join(outDir, "index.html"))) {
    throw new Error(`Vite finished without writing ${NodePath.join(outDir, "index.html")}.`);
  }
};

const bundleServerEntry = (
  entry: string,
  outfile: string,
  meta: DesktopChannelMeta,
  run: RunCommand,
) =>
  run(
    [
      "bun",
      "build",
      `apps/server/src/${entry}`,
      "--target=bun",
      "--format=esm",
      `--define=__SCUTTLE_DESKTOP_BUILD__=${JSON.stringify({ version: meta.version, env: meta.env })}`,
      `--outfile=${outfile}`,
    ],
    { cwd: REPO_ROOT },
  );

const bundleServerFiles = async (
  outDir: string,
  meta: DesktopChannelMeta,
  run: RunCommand,
): Promise<void> => {
  log("Bundling @scuttle/server entrypoint and MCP bridge...");
  recreateDir(outDir);
  await bundleServerEntry("main.ts", NodePath.join(outDir, "server.mjs"), meta, run);
  await bundleServerEntry(
    "mcp/stdioBridge.ts",
    NodePath.join(outDir, "stdioBridge.mjs"),
    meta,
    run,
  );
};

// The speech subprocess resolves its native packages at runtime, outside Bun's import graph.
export const bundleServerEntrypoint = async (
  outDir: string,
  meta: DesktopChannelMeta,
  run: RunCommand = runChecked,
): Promise<void> => {
  await bundleServerFiles(outDir, meta, run);
  stageSpeechRuntime(REPO_ROOT, outDir, process.platform, process.arch);
};

export const bundleServerEntrypointForWindowsFromWsl = async (
  outDir: string,
  meta: DesktopChannelMeta,
  run: RunCommand = runChecked,
): Promise<void> => {
  await bundleServerFiles(outDir, meta, run);
  await withPrivateTempDir("scuttle-speech-", async (root) => {
    for (const pattern of [
      "package.json",
      "bun.lock",
      "apps/*/package.json",
      "packages/*/package.json",
    ]) {
      for (const file of new Bun.Glob(pattern).scanSync({ cwd: REPO_ROOT })) {
        const dest = NodePath.join(root, file);
        NodeFS.mkdirSync(NodePath.dirname(dest), { recursive: true });
        NodeFS.copyFileSync(NodePath.join(REPO_ROOT, file), dest);
      }
    }
    await run(
      [
        "bun",
        "install",
        "--frozen-lockfile",
        "--ignore-scripts",
        "--os=win32",
        "--cpu=x64",
        "--filter",
        "@scuttle/server",
      ],
      { cwd: root },
    );
    stageSpeechRuntime(root, outDir, "win32", "x64");
  });
};
