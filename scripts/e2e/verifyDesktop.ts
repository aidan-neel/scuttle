import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { rmWithRetry } from "../compile-desktop-shared.ts";
import { buildDesktopBundle } from "../desktop-bundle.ts";
import { DESKTOP_CHANNEL_META, parseDesktopCompileArgs } from "../desktop-compile-args.ts";
import { isWslHost, readWindowsHostEnv, toHostFsPath } from "../desktop-wsl.ts";
import { checkBundleLayout, resolveBundleLayout } from "./desktopBundle.ts";
import { runScenarioSuite, summarize } from "./run.ts";
import { SCENARIOS } from "./scenarios.ts";

const USAGE = `Usage: bun run desktop:verify [options]

Compiles the desktop app without installing it, checks the bundle layout, then boots the
compiled server with the compiled web assets and runs every E2E scenario against them.

Options:
  --env dev|canary|stable   Build channel (default: dev)
  --bundle <dir>            Verify an already compiled bundle instead of compiling
  --screenshots-dir <dir>   Keep screenshots and the report here (default: kept only on failure)
  --keep-temp               Keep the isolated server state for inspection
  --help                    Show this help
`;

const log = (line: string) => process.stdout.write(`${line}\n`);

const makeStageDir = async (): Promise<string | undefined> => {
  if (!isWslHost()) return undefined;
  const { localAppDataWin } = await readWindowsHostEnv();
  const tempDir = await toHostFsPath(`${localAppDataWin}\\Temp`);
  return NodeFS.mkdtempSync(NodePath.join(tempDir, "scuttle-desktop-verify-"));
};

const verifyBundle = async (
  bundleDir: string,
  options: { readonly screenshotsDir: string | undefined; readonly keepTemp: boolean },
): Promise<boolean> => {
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
    only: null,
    screenshotsDir: artifactsDir,
  });
  summarize(results);
  const consoleErrors = results.reduce((sum, r) => sum + r.consoleErrors.length, 0);
  const failedRequests = results.reduce((sum, r) => sum + r.networkFailures.length, 0);
  log(`${consoleErrors} console errors, ${failedRequests} failed requests`);
  const ok = results.length === SCENARIOS.length && results.every((r) => r.status === "pass");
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
  const options = {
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
    const stageDir = await makeStageDir();
    try {
      const built = await buildDesktopBundle(
        DESKTOP_CHANNEL_META[env],
        stageDir === undefined ? {} : { wslStageDir: stageDir },
      );
      ok = await verifyBundle(built.bundleDir, options);
    } finally {
      if (stageDir !== undefined) await rmWithRetry(stageDir);
    }
  }
  log(ok ? "\nDesktop bundle verified." : "\nDesktop bundle verification FAILED.");
  return ok ? 0 : 1;
};

try {
  process.exit(await main(process.argv.slice(2)));
} catch (err) {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
}
