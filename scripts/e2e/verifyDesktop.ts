import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { rmWithRetry } from "../compile-desktop-shared.ts";
import {
  DESKTOP_CHANNEL_META,
  type DesktopChannelMeta,
  parseDesktopCompileArgs,
} from "../desktop-compile-args.ts";
import { buildDesktopApp, findBuildArtifact, type TauriBuild } from "../desktop-tauri.ts";
import { extractAppImage, installNsisSilently, uninstallNsisSilently } from "../desktop-unpack.ts";
import { isWslHost, readWindowsHostDirs, toHostFsPath } from "../desktop-wsl.ts";
import { checkBundleLayout, resolveBundleLayout } from "./desktopBundle.ts";
import { runScenarioSuite, summarize } from "./run.ts";
import { parseOnly, selectedScenarios } from "./scenarioSelection.ts";

const USAGE = `Usage: bun run desktop:verify [options]

Builds the Tauri desktop app without installing it, unpacks it into a private folder (the .app
on macOS, the extracted AppImage on Linux, a silent NSIS install on Windows), checks the bundle
layout, then boots the bundled server with the bundled web assets and runs every E2E scenario.

Options:
  --env dev|stable          Build channel (default: dev)
  --bundle <dir>            Verify an unpacked bundle (.app, AppImage root, or install folder)
  --only <ids>              Run only these scenarios, e.g. --only 18,28 (a release needs them all)
  --keep-bundle             Keep the unpacked bundle after a pass too (default: kept only on failure)
  --screenshots-dir <dir>   Keep screenshots and the report here (default: kept only on failure)
  --keep-temp               Keep the isolated server state for inspection
  --help                    Show this help
`;

interface VerifyOptions {
  readonly only: ReadonlySet<number> | null;
  readonly screenshotsDir: string | undefined;
  readonly keepTemp: boolean;
}

const log = (line: string) => process.stdout.write(`${line}\n`);

const makeWorkDir = async (): Promise<string> => {
  if (!isWslHost()) return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-verify-"));
  const { localAppDataWin } = await readWindowsHostDirs();
  const tempDir = await toHostFsPath(`${localAppDataWin}\\Temp`);
  return NodeFS.mkdtempSync(NodePath.join(tempDir, "scuttle-desktop-verify-"));
};

const unpackBuild = async (build: TauriBuild, meta: DesktopChannelMeta, workDir: string) => {
  if (build.platform === "macos") {
    return NodePath.join(build.bundleRoot, "macos", `${meta.productName}.app`);
  }
  if (build.platform === "linux") {
    return extractAppImage(findBuildArtifact(build, /\.AppImage$/), workDir);
  }
  const installDir = NodePath.join(workDir, "Scuttle Verify");
  await installNsisSilently(findBuildArtifact(build, /-setup\.exe$/), installDir);
  return installDir;
};

const removeBundle = async (bundleDir: string | null, workDir: string) => {
  if (bundleDir !== null && NodeFS.existsSync(NodePath.join(bundleDir, "uninstall.exe"))) {
    await uninstallNsisSilently(bundleDir, { wait: true });
  }
  await rmWithRetry(workDir);
};

const describeKeptBundle = (bundleDir: string) => {
  log(`\nKept the unpacked bundle. Rerun scenarios against it without a rebuild:`);
  log(`  bun run desktop:verify --bundle "${bundleDir}" --only <ids>`);
  if (NodeFS.existsSync(NodePath.join(bundleDir, "uninstall.exe"))) {
    log("Run uninstall.exe in that folder when you are done with it.");
  }
};

const verifyFreshBuild = async (
  env: DesktopChannelMeta["env"],
  options: VerifyOptions & { readonly keepBundle: boolean },
): Promise<boolean> => {
  const meta = DESKTOP_CHANNEL_META[env];
  const workDir = await makeWorkDir();
  let bundleDir: string | null = null;
  let ok = false;
  try {
    const build = await buildDesktopApp(meta, { updaterArtifacts: false });
    bundleDir = await unpackBuild(build, meta, workDir);
    ok = await verifyBundle(bundleDir, options);
    return ok;
  } finally {
    if (bundleDir !== null && (options.keepBundle || !ok)) describeKeptBundle(bundleDir);
    else await removeBundle(bundleDir, workDir);
  }
};

const verifyBundle = async (bundleDir: string, options: VerifyOptions): Promise<boolean> => {
  const layout = resolveBundleLayout(bundleDir);
  log(`\n=== Bundle layout: ${bundleDir} ===`);
  const checks = checkBundleLayout(layout);
  for (const check of checks) log(`${check.ok ? "✓" : "✗"} ${check.label} (${check.detail})`);
  if (checks.some((check) => !check.ok)) {
    log("\nThe compiled desktop bundle is incomplete; skipped the E2E scenarios.");
    return false;
  }

  const artifactsDir =
    options.screenshotsDir ??
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-desktop-verify-artifacts-"));
  NodeFS.mkdirSync(artifactsDir, { recursive: true });
  log("\n=== E2E scenarios against the compiled bundle ===");
  const results = await runScenarioSuite({
    web: layout,
    keepTemp: options.keepTemp,
    only: options.only,
    screenshotsDir: artifactsDir,
  });
  summarize(results);
  const consoleErrors = results.reduce((sum, r) => sum + r.consoleErrors.length, 0);
  const failedRequests = results.reduce((sum, r) => sum + r.networkFailures.length, 0);
  log(`${consoleErrors} console errors, ${failedRequests} failed requests`);
  const ok =
    results.length === selectedScenarios(options.only).length &&
    results.every((r) => r.status === "pass");
  if (ok && options.screenshotsDir === undefined) {
    NodeFS.rmSync(artifactsDir, { recursive: true, force: true });
  } else {
    NodeFS.writeFileSync(
      NodePath.join(artifactsDir, "scenarios-report.json"),
      `${JSON.stringify(results, null, 2)}\n`,
    );
    log(`artifacts: ${artifactsDir}`);
  }
  return ok;
};

const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      env: { type: "string" },
      bundle: { type: "string" },
      only: { type: "string" },
      "keep-bundle": { type: "boolean", default: false },
      "screenshots-dir": { type: "string" },
      "keep-temp": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (values.bundle !== undefined && values["keep-bundle"]) {
    throw new Error("--keep-bundle is for a fresh build; a --bundle folder is always kept.");
  }

  const options = {
    only: parseOnly(values.only),
    screenshotsDir:
      values["screenshots-dir"] === undefined
        ? undefined
        : NodePath.resolve(values["screenshots-dir"]),
    keepTemp: values["keep-temp"],
  };
  let ok: boolean;
  if (values.bundle !== undefined) {
    ok = await verifyBundle(NodePath.resolve(values.bundle), options);
  } else {
    const { env } = parseDesktopCompileArgs(
      values.env === undefined ? [] : [`--env=${values.env}`],
    );
    ok = await verifyFreshBuild(env, { ...options, keepBundle: values["keep-bundle"] });
  }
  const scope = options.only === null ? "" : ` for scenarios ${[...options.only].join(", ")} only`;
  log(ok ? `\nDesktop bundle verified${scope}.` : "\nDesktop bundle verification FAILED.");
  return ok ? 0 : 1;
};

try {
  process.exit(await main(process.argv.slice(2)));
} catch (err) {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
}
