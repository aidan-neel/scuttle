import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import {
  buildLocalServerEnv,
  spawnManagedScuttleServer,
} from "../apps/desktop/src/bun/serverProcess.ts";
import { log, REPO_ARTIFACTS_DIR } from "./compile-desktop-shared.ts";
import {
  checkInfoPlist,
  checkMicrophoneUsage,
  checkPayloadChecksum,
  checkSignature,
  checkUpdateFeed,
  checkVolumeEntries,
  expectedInstalledBundleName,
  type InstallerMetadata,
  isArm64,
  type MacCheck,
  missingEntitlements,
  parseCodesignDetails,
  parseInstallerMetadata,
  parsePayloadChecksum,
  readBundleExecutable,
  type VolumeEntry,
} from "./desktop-macos.ts";
import { withPrivateTempDir } from "./desktop-payload.ts";
import { capture } from "./desktop-wsl.ts";
import { checkBundleLayout, resolveBundleLayout } from "./e2e/desktopBundle.ts";

const USAGE = `Usage: bun scripts/desktop-verify-macos.ts [options]

Mounts the built macOS disk image and checks it the way a user's Mac will run it: the volume
layout, the installer app and the app it installs, their signatures and entitlements, the update
feed checksum, and a boot of the bundled server with the bundled Bun. Runs only on macOS.

Options:
  --artifacts <dir>      Directory with the .dmg, .app.tar.zst and checksum.json (default: apps/desktop/artifacts)
  --require-notarized    Require a Developer ID signature that Gatekeeper accepts
  --help                 Show this help
`;

const SIGNED_EXECUTABLES = ["launcher", "bun"] as const;

const captureChecked = async (argv: ReadonlyArray<string>): Promise<string> => {
  const result = await capture(argv);
  if (result.exitCode !== 0) {
    throw new Error(
      `${argv.join(" ")} failed (${result.exitCode}): ${result.stderr || result.stdout}`,
    );
  }
  return result.stdout;
};

const readPlist = async (path: string): Promise<unknown> =>
  JSON.parse(await captureChecked(["plutil", "-convert", "json", "-o", "-", path]));

const readJson = (path: string): unknown => JSON.parse(NodeFS.readFileSync(path, "utf8"));

const sha256 = (bytes: Uint8Array): string =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");

const findOne = (dir: string, suffix: string): string => {
  const matches = NodeFS.readdirSync(dir).filter((name) => name.endsWith(suffix));
  if (matches.length !== 1) {
    throw new Error(
      `Expected one *${suffix} in ${dir}, found ${matches.length}. Build the app first.`,
    );
  }
  return NodePath.join(dir, matches[0]!);
};

const readVolume = (mountPoint: string): ReadonlyArray<VolumeEntry> =>
  NodeFS.readdirSync(mountPoint, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .map((entry): VolumeEntry => {
      const path = NodePath.join(mountPoint, entry.name);
      if (entry.isSymbolicLink()) {
        return { kind: "symlink", name: entry.name, target: NodeFS.readlinkSync(path) };
      }
      return entry.isDirectory()
        ? { kind: "directory", name: entry.name }
        : { kind: "file", name: entry.name };
    });

const checkCodesignVerify = async (role: string, appPath: string): Promise<MacCheck> => {
  const result = await capture([
    "codesign",
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    appPath,
  ]);
  const lastLine = `${result.stdout}\n${result.stderr}`.trim().split("\n").at(-1) ?? "";
  return {
    label: `${role} passes codesign --verify --deep --strict`,
    ok: result.exitCode === 0,
    detail: lastLine,
  };
};

const checkExecutable = async (role: string, path: string): Promise<MacCheck> => {
  const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
  const executable = stat !== undefined && stat.isFile() && (stat.mode & 0o111) !== 0;
  const archs = executable ? (await capture(["lipo", "-archs", path])).stdout : "";
  return {
    label: `${role} ${NodePath.basename(path)} is an executable arm64 Mach-O`,
    ok: executable && isArm64(archs),
    detail: executable ? `archs: ${archs || "unknown"}` : `missing or not executable: ${path}`,
  };
};

const checkApp = async (
  role: string,
  appPath: string,
  identifier: string,
  requireDeveloperId: boolean,
): Promise<{ readonly checks: ReadonlyArray<MacCheck>; readonly infoPlist: unknown }> => {
  const infoPlist = await readPlist(NodePath.join(appPath, "Contents/Info.plist"));
  const executable = readBundleExecutable(infoPlist) ?? "launcher";
  const signature = await capture(["codesign", "-dvvv", appPath]);
  const checks = [
    ...checkInfoPlist(role, infoPlist, identifier),
    await checkExecutable(role, NodePath.join(appPath, "Contents/MacOS", executable)),
    await checkCodesignVerify(role, appPath),
    ...checkSignature(
      role,
      parseCodesignDetails(`${signature.stdout}\n${signature.stderr}`),
      requireDeveloperId,
    ),
  ];

  return { checks, infoPlist };
};

const checkEntitlements = async (binary: string, workDir: string): Promise<MacCheck> => {
  const plistPath = NodePath.join(workDir, `${NodePath.basename(binary)}.entitlements.plist`);
  const result = await capture(["codesign", "-d", "--entitlements", plistPath, "--xml", binary]);
  const missing =
    result.exitCode === 0 && NodeFS.existsSync(plistPath)
      ? missingEntitlements(await readPlist(plistPath))
      : missingEntitlements(null);
  return {
    label: `app ${NodePath.basename(binary)} has the hardened runtime entitlements`,
    ok: missing.length === 0,
    detail: missing.length === 0 ? "all present" : `missing: ${missing.join(", ")}`,
  };
};

const checkGatekeeper = async (appPath: string, requireNotarized: boolean): Promise<MacCheck> => {
  const result = await capture(["spctl", "--assess", "--type", "execute", "-vv", appPath]);
  const detail = `${result.stdout}\n${result.stderr}`.trim().replaceAll("\n", "; ");
  if (requireNotarized) {
    return { label: "Gatekeeper accepts the installer app", ok: result.exitCode === 0, detail };
  }
  return {
    label: "Gatekeeper assessment (informational: ad-hoc builds need Open Anyway)",
    ok: true,
    detail,
  };
};

interface UpdateFeed {
  readonly archivePath: string;
  readonly checksumPath: string;
  readonly updatePath: string;
}

const checkInstalledApp = async (
  installer: Installer,
  feed: UpdateFeed,
  options: { readonly workDir: string; readonly requireNotarized: boolean },
): Promise<ReadonlyArray<MacCheck>> => {
  const { archive: archiveBytes, metadata } = installer;
  const checksumJson = readJson(feed.checksumPath);
  const feedCheck = checkUpdateFeed(
    readJson(feed.updatePath),
    checksumJson,
    metadata,
    NodePath.basename(feed.archivePath),
  );
  const expected = parsePayloadChecksum(checksumJson);
  if (expected === null) {
    return [
      feedCheck,
      { label: "update feed checksum.json", ok: false, detail: `invalid ${feed.checksumPath}` },
    ];
  }
  const tar = Bun.zstdDecompressSync(archiveBytes);
  const checksum = checkPayloadChecksum(expected, {
    tarSha256: sha256(tar),
    tarSize: tar.byteLength,
  });
  const extractDir = NodePath.join(options.workDir, "installed");
  NodeFS.mkdirSync(extractDir);
  const tarPath = NodePath.join(options.workDir, "payload.tar");
  NodeFS.writeFileSync(tarPath, tar);
  await captureChecked(["tar", "-xf", tarPath, "-C", extractDir]);

  const appName = expectedInstalledBundleName(metadata);
  const appPath = NodePath.join(extractDir, appName);
  if (!NodeFS.existsSync(NodePath.join(appPath, "Contents/Info.plist"))) {
    const found = NodeFS.readdirSync(extractDir).join(", ") || "nothing";
    return [
      feedCheck,
      checksum,
      { label: `app archive holds ${appName}`, ok: false, detail: `found ${found}` },
    ];
  }
  const macosDir = NodePath.join(appPath, "Contents/MacOS");
  const app = await checkApp("app", appPath, metadata.identifier, options.requireNotarized);
  const binaries = await Promise.all(
    NodeFS.readdirSync(macosDir).map((name) =>
      checkExecutable("app", NodePath.join(macosDir, name)),
    ),
  );
  const entitlements = await Promise.all(
    SIGNED_EXECUTABLES.map((name) =>
      checkEntitlements(NodePath.join(macosDir, name), options.workDir),
    ),
  );
  const layout = resolveBundleLayout(appPath);

  return [
    feedCheck,
    checksum,
    { label: `app archive holds ${appName}`, ok: true, detail: appPath },
    ...app.checks,
    checkMicrophoneUsage(app.infoPlist),
    ...binaries,
    ...entitlements,
    ...checkBundleLayout(layout),
    ...(await smokeBootServer(layout)),
  ];
};

const smokeBootServer = (layout: ReturnType<typeof resolveBundleLayout>) =>
  withPrivateTempDir("scuttle-macos-smoke-", async (dir): Promise<ReadonlyArray<MacCheck>> => {
    const label = "bundled server boots with the bundled Bun";
    try {
      const server = await spawnManagedScuttleServer({
        cmd: [layout.bunRuntime, layout.serverScript],
        label: "bundled Scuttle server",
        cwd: dir,
        verifyHttpReady: true,
        env: buildLocalServerEnv({
          baseEnv: { ...process.env, HOME: dir },
          dbPath: NodePath.join(dir, "scuttle.db"),
          preferredPort: 0,
          webDistDir: layout.webDistDir,
          skillsRoot: layout.skillsRoot,
        }),
      });
      try {
        const response = await fetch(server.url, { signal: AbortSignal.timeout(5_000) });
        const html = await response.text();
        return [
          { label, ok: true, detail: server.url },
          {
            label: "bundled server serves the app shell",
            ok: response.ok && html.includes('type="module"'),
            detail: `GET / -> ${response.status}`,
          },
        ];
      } finally {
        await server.stop();
      }
    } catch (error) {
      return [{ label, ok: false, detail: error instanceof Error ? error.message : String(error) }];
    }
  });

interface Installer {
  readonly metadata: InstallerMetadata;
  readonly archive: Uint8Array;
}

const checkInstaller = async (
  appPath: string,
  feedArchive: string,
  requireNotarized: boolean,
): Promise<{ readonly checks: ReadonlyArray<MacCheck>; readonly installer: Installer | null }> => {
  const metadataPath = NodePath.join(appPath, "Contents/Resources/metadata.json");
  const metadata = parseInstallerMetadata(readJson(metadataPath));
  if (metadata === null) {
    return {
      checks: [
        { label: "installer app metadata.json", ok: false, detail: `invalid ${metadataPath}` },
      ],
      installer: null,
    };
  }
  const app = await checkApp("installer app", appPath, metadata.identifier, requireNotarized);
  const checks = [...app.checks, await checkGatekeeper(appPath, requireNotarized)];

  const archivePath = NodePath.join(appPath, "Contents/Resources", `${metadata.hash}.tar.zst`);
  if (!NodeFS.existsSync(archivePath)) {
    checks.push({ label: "installer app embeds the app archive", ok: false, detail: archivePath });
    return { checks, installer: null };
  }
  const archive = new Uint8Array(NodeFS.readFileSync(archivePath));
  const feedDigest = sha256(new Uint8Array(NodeFS.readFileSync(feedArchive)));
  checks.push({
    label: "installer app embeds the same archive as the update feed",
    ok: sha256(archive) === feedDigest,
    detail: NodePath.basename(feedArchive),
  });

  return { checks, installer: { metadata, archive } };
};

const DETACH_ATTEMPTS = 3;

const detachVolume = async (mountPoint: string): Promise<MacCheck> => {
  const label = "disk image detaches cleanly";
  for (let attempt = 1; ; attempt += 1) {
    const result = await capture(["hdiutil", "detach", mountPoint, "-force"]);
    if (result.exitCode === 0) {
      NodeFS.rmdirSync(mountPoint);
      return { label, ok: true, detail: mountPoint };
    }
    if (attempt === DETACH_ATTEMPTS) {
      return { label, ok: false, detail: `still mounted at ${mountPoint}: ${result.stderr}` };
    }
    await Bun.sleep(1_000 * attempt);
  }
};

// The mount point lives outside the work directory, so a volume that fails to detach is
// reported as a failed check instead of breaking the work directory cleanup.
const checkMountedImage = async (
  dmg: string,
  feedArchive: string,
  requireNotarized: boolean,
): Promise<{ readonly checks: ReadonlyArray<MacCheck>; readonly installer: Installer | null }> => {
  const mountPoint = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-macos-volume-"));
  await captureChecked([
    "hdiutil",
    "attach",
    "-nobrowse",
    "-readonly",
    "-noautoopen",
    "-mountpoint",
    mountPoint,
    dmg,
  ]);
  let detached: MacCheck | null = null;
  try {
    const entries = readVolume(mountPoint);
    const volumeChecks = checkVolumeEntries(entries);
    const appEntry = entries.find(
      (entry) => entry.kind === "directory" && entry.name.endsWith(".app"),
    );
    const installer =
      appEntry === undefined
        ? { checks: [], installer: null }
        : await checkInstaller(
            NodePath.join(mountPoint, appEntry.name),
            feedArchive,
            requireNotarized,
          );
    detached = await detachVolume(mountPoint);
    return {
      checks: [...volumeChecks, ...installer.checks, detached],
      installer: installer.installer,
    };
  } finally {
    if (detached === null) await detachVolume(mountPoint);
  }
};

const verifyDiskImage = (artifactsDir: string, requireNotarized: boolean) =>
  withPrivateTempDir("scuttle-macos-verify-", async (workDir): Promise<ReadonlyArray<MacCheck>> => {
    const dmg = findOne(artifactsDir, ".dmg");
    const feedArchive = findOne(artifactsDir, ".app.tar.zst");
    const checksumPath = findOne(artifactsDir, "-checksum.json");
    const updatePath = findOne(artifactsDir, "-update.json");
    log(`=== Disk image: ${dmg} ===`);

    const imageCheck = await capture(["hdiutil", "verify", dmg]);
    const imageChecksum: MacCheck = {
      label: "disk image checksum verifies",
      ok: imageCheck.exitCode === 0,
      detail: `${imageCheck.stdout}\n${imageCheck.stderr}`.trim().split("\n").at(-1) ?? "",
    };
    const mounted = await checkMountedImage(dmg, feedArchive, requireNotarized);
    if (mounted.installer === null) return [imageChecksum, ...mounted.checks];

    const installed = await checkInstalledApp(
      mounted.installer,
      { archivePath: feedArchive, checksumPath, updatePath },
      { workDir, requireNotarized },
    );
    return [imageChecksum, ...mounted.checks, ...installed];
  });

const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      artifacts: { type: "string" },
      "require-notarized": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (process.platform !== "darwin") {
    log(
      "desktop-verify-macos needs macOS: it mounts the image with hdiutil and checks it with codesign.",
    );
    return 1;
  }

  const checks = await verifyDiskImage(
    NodePath.resolve(values.artifacts ?? REPO_ARTIFACTS_DIR),
    values["require-notarized"],
  );
  for (const check of checks) log(`${check.ok ? "✓" : "✗"} ${check.label} (${check.detail})`);
  const failed = checks.filter((check) => !check.ok);
  log(
    failed.length === 0
      ? "\nThe macOS disk image is sound."
      : `\n${failed.length} macOS packaging checks failed.`,
  );
  return failed.length === 0 ? 0 : 1;
};

process.exitCode = await main(process.argv.slice(2));
