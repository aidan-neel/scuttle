import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { log, REPO_ARTIFACTS_DIR } from "./compile-desktop-shared.ts";
import {
  checkPayloadChecksum,
  checkUpdateFeed,
  type MacCheck as PackageCheck,
  parsePayloadChecksum,
} from "./desktop-macos.ts";
import { withPrivateTempDir } from "./desktop-payload.ts";
import { findOne, readJson, sha256, smokeBootServer } from "./desktop-verify-shared.ts";
import { readWindowsInstaller, type WindowsInstaller } from "./desktop-win-artifacts.ts";
import { capture } from "./desktop-wsl.ts";
import { checkBundleLayout, resolveBundleLayout } from "./e2e/desktopBundle.ts";

const USAGE = `Usage: bun scripts/desktop-verify-windows.ts [options]

Unpacks the built Windows installer zip and checks what Setup.exe will install: the update feed
checksum, the app layout, and a boot of the bundled server with the bundled Bun. Runs only on
Windows.

Options:
  --artifacts <dir>   Directory with the Setup zip, .tar.zst and feed (default: apps/desktop/artifacts)
  --help              Show this help
`;

// Git for Windows puts a GNU tar on PATH that cannot read zip files.
const SYSTEM_TAR = NodePath.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");

const extract = async (archive: string, into: string): Promise<void> => {
  NodeFS.mkdirSync(into);
  const result = await capture([SYSTEM_TAR, "-xf", archive, "-C", into]);
  if (result.exitCode !== 0) {
    throw new Error(`Could not extract ${archive} (${result.exitCode}): ${result.stderr}`);
  }
};

interface UpdateFeed {
  readonly archivePath: string;
  readonly checksumPath: string;
  readonly updatePath: string;
}

const checkInstalledApp = async (
  installer: WindowsInstaller,
  feed: UpdateFeed,
  workDir: string,
): Promise<ReadonlyArray<PackageCheck>> => {
  const archive = new Uint8Array(NodeFS.readFileSync(installer.archivePath));
  const sameArchive: PackageCheck = {
    label: "installer holds the same archive as the update feed",
    ok: sha256(archive) === sha256(new Uint8Array(NodeFS.readFileSync(feed.archivePath))),
    detail: NodePath.basename(feed.archivePath),
  };
  const checksumJson = readJson(feed.checksumPath);
  const feedCheck = checkUpdateFeed(
    readJson(feed.updatePath),
    checksumJson,
    installer.metadata,
    NodePath.basename(feed.archivePath),
  );
  const expected = parsePayloadChecksum(checksumJson);
  if (expected === null) {
    return [
      sameArchive,
      feedCheck,
      { label: "update feed checksum.json", ok: false, detail: `invalid ${feed.checksumPath}` },
    ];
  }

  const tar = Bun.zstdDecompressSync(archive);
  const checksum = checkPayloadChecksum(expected, {
    tarSha256: sha256(tar),
    tarSize: tar.byteLength,
  });
  const tarPath = NodePath.join(workDir, "payload.tar");
  NodeFS.writeFileSync(tarPath, tar);
  const installedDir = NodePath.join(workDir, "installed");
  await extract(tarPath, installedDir);

  const appDir = NodeFS.readdirSync(installedDir)
    .map((name) => NodePath.join(installedDir, name))
    .find((dir) => NodeFS.existsSync(NodePath.join(dir, "bin/launcher.exe")));
  if (appDir === undefined) {
    const found = NodeFS.readdirSync(installedDir).join(", ") || "nothing";
    return [
      sameArchive,
      feedCheck,
      checksum,
      { label: "app archive holds bin/launcher.exe", ok: false, detail: `found ${found}` },
    ];
  }
  const layout = resolveBundleLayout(appDir);

  return [
    sameArchive,
    feedCheck,
    checksum,
    ...checkBundleLayout(layout),
    ...(await smokeBootServer(layout)),
  ];
};

const verifyInstaller = (artifactsDir: string) =>
  withPrivateTempDir(
    "scuttle-windows-verify-",
    async (workDir): Promise<ReadonlyArray<PackageCheck>> => {
      const zip = findOne(artifactsDir, ".zip");
      const feed = {
        archivePath: findOne(artifactsDir, ".tar.zst"),
        checksumPath: findOne(artifactsDir, "-checksum.json"),
        updatePath: findOne(artifactsDir, "-update.json"),
      };
      log(`=== Installer: ${zip} ===`);
      const setupDir = NodePath.join(workDir, "setup");
      await extract(zip, setupDir);

      const { checks, installer } = readWindowsInstaller(setupDir);
      if (installer === null) return checks;
      return [...checks, ...(await checkInstalledApp(installer, feed, workDir))];
    },
  );

const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      artifacts: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (process.platform !== "win32") {
    log("desktop-verify-windows needs Windows: it boots the bundled bun.exe.");
    return 1;
  }

  const checks = await verifyInstaller(NodePath.resolve(values.artifacts ?? REPO_ARTIFACTS_DIR));
  for (const check of checks) log(`${check.ok ? "✓" : "✗"} ${check.label} (${check.detail})`);
  const failed = checks.filter((check) => !check.ok);
  log(
    failed.length === 0
      ? "\nThe Windows installer is sound."
      : `\n${failed.length} Windows packaging checks failed.`,
  );
  return failed.length === 0 ? 0 : 1;
};

process.exitCode = await main(process.argv.slice(2));
