import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { log, REPO_ARTIFACTS_DIR } from "./compile-desktop-shared.ts";
import type { MacCheck as PackageCheck } from "./desktop-macos.ts";
import { withPrivateTempDir } from "./desktop-payload.ts";
import { installNsisSilently, uninstallNsisSilently } from "./desktop-unpack.ts";
import {
  checkSignatureFile,
  findOne,
  reportChecks,
  smokeBootServer,
} from "./desktop-verify-shared.ts";
import { checkBundleLayout, resolveBundleLayout } from "./e2e/desktopBundle.ts";

const USAGE = `Usage: bun scripts/desktop-verify-windows.ts [options]

Checks the Tauri NSIS installer the way a user's PC runs it: installs it silently into a
temporary folder, checks the installed app, boots the bundled server with the scuttle-bun
sidecar, and uninstalls it again. Runs only on Windows.

Options:
  --artifacts <dir>     Directory with the *-setup.exe (default: apps/desktop/artifacts)
  --require-signature   Require the updater signature (*-setup.exe.sig) beside the installer
  --help                Show this help
`;

const isWindowsExecutable = (path: string): boolean =>
  NodeFS.readFileSync(path).subarray(0, 2).toString("latin1") === "MZ";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const installAndCheck = async (setup: string, workDir: string) => {
  const installDir = NodePath.join(workDir, "Scuttle Verify");
  try {
    await installNsisSilently(setup, installDir);
  } catch (error) {
    return [{ label: "installer runs silently with /S", ok: false, detail: errorText(error) }];
  }

  const layout = resolveBundleLayout(installDir);
  const checks: PackageCheck[] = [
    { label: "installer runs silently with /S", ok: true, detail: installDir },
    ...checkBundleLayout(layout),
    ...(await smokeBootServer(layout)),
  ];
  try {
    const ran = await uninstallNsisSilently(installDir, { wait: true });
    const removed = ran && !NodeFS.existsSync(layout.executable);
    checks.push({
      label: "uninstaller removes the app silently",
      ok: removed,
      detail: ran ? installDir : "no uninstall.exe in the install folder",
    });
  } catch (error) {
    checks.push({
      label: "uninstaller removes the app silently",
      ok: false,
      detail: errorText(error),
    });
  }
  return checks;
};

const verifyInstaller = (artifactsDir: string, requireSignature: boolean) =>
  withPrivateTempDir(
    "scuttle-windows-verify-",
    async (workDir): Promise<ReadonlyArray<PackageCheck>> => {
      const setup = findOne(artifactsDir, /-setup\.exe$/);
      log(`=== Installer: ${setup} ===`);
      return [
        {
          label: "installer is one Windows executable",
          ok: isWindowsExecutable(setup),
          detail: NodePath.basename(setup),
        },
        checkSignatureFile(setup, requireSignature),
        ...(await installAndCheck(setup, workDir)),
      ];
    },
  );

const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      artifacts: { type: "string" },
      "require-signature": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (process.platform !== "win32") {
    log(
      "desktop-verify-windows needs Windows: it runs the NSIS installer and the bundled bun.exe.",
    );
    return 1;
  }

  const artifactsDir = NodePath.resolve(values.artifacts ?? REPO_ARTIFACTS_DIR);
  const checks = await verifyInstaller(artifactsDir, values["require-signature"]);
  return reportChecks(checks, "Windows installer");
};

process.exitCode = await main(process.argv.slice(2));
