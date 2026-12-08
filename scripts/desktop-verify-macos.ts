import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { log, REPO_ARTIFACTS_DIR } from "./compile-desktop-shared.ts";
import {
  type BundledApp,
  checkInfoPlist,
  checkMicrophoneUsage,
  checkSignature,
  checkUpdaterArchive,
  checkVolumeEntries,
  isArm64,
  type MacCheck,
  missingEntitlements,
  parseCodesignDetails,
  readBundleExecutable,
  readBundleVersion,
  type VolumeEntry,
} from "./desktop-macos.ts";
import { withPrivateTempDir } from "./desktop-payload.ts";
import {
  checkSignatureFile,
  findOne,
  reportChecks,
  smokeBootServer,
} from "./desktop-verify-shared.ts";
import { capture } from "./desktop-wsl.ts";
import { checkBundleLayout, resolveBundleLayout } from "./e2e/desktopBundle.ts";

const USAGE = `Usage: bun scripts/desktop-verify-macos.ts [options]

Mounts the Tauri disk image and checks it the way a user's Mac runs it: the volume layout, the
app's Info.plist, signature, entitlements and arm64 binaries, the updater archive, and a boot of
the bundled server with the scuttle-bun sidecar. Runs only on macOS.

Options:
  --artifacts <dir>      Directory with the .dmg and .app.tar.gz (default: apps/desktop/artifacts)
  --identifier <id>      Expected CFBundleIdentifier (default: dev.scuttle.app)
  --require-signature    Require the updater signature (.app.tar.gz.sig)
  --require-notarized    Require a Developer ID signature that Gatekeeper accepts
  --help                 Show this help
`;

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

const fileSha256 = (path: string): string | null =>
  NodeFS.existsSync(path)
    ? NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex")
    : null;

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

const lastLine = (result: { readonly stdout: string; readonly stderr: string }) =>
  `${result.stdout}\n${result.stderr}`.trim().split("\n").at(-1) ?? "";

const checkExecutable = async (path: string): Promise<MacCheck> => {
  const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
  const executable = stat !== undefined && stat.isFile() && (stat.mode & 0o111) !== 0;
  const archs = executable ? (await capture(["lipo", "-archs", path])).stdout : "";
  return {
    label: `${NodePath.basename(path)} is an executable arm64 Mach-O`,
    ok: executable && isArm64(archs),
    detail: executable ? `archs: ${archs || "unknown"}` : `missing or not executable: ${path}`,
  };
};

const checkEntitlements = async (binary: string, workDir: string): Promise<MacCheck> => {
  const plistPath = NodePath.join(workDir, `${NodePath.basename(binary)}.entitlements.plist`);
  const result = await capture(["codesign", "-d", "--entitlements", plistPath, "--xml", binary]);
  const signed = result.exitCode === 0 && NodeFS.existsSync(plistPath);
  const missing = missingEntitlements(signed ? await readPlist(plistPath) : null);
  return {
    label: `${NodePath.basename(binary)} has the hardened runtime entitlements`,
    ok: missing.length === 0,
    detail: missing.length === 0 ? "all present" : `missing: ${missing.join(", ")}`,
  };
};

const checkGatekeeper = async (appPath: string, requireNotarized: boolean): Promise<MacCheck> => {
  const result = await capture(["spctl", "--assess", "--type", "execute", "-vv", appPath]);
  const detail = `${result.stdout}\n${result.stderr}`.trim().replaceAll("\n", "; ");
  return requireNotarized
    ? { label: "Gatekeeper accepts the app", ok: result.exitCode === 0, detail }
    : { label: "Gatekeeper assessment (informational for ad-hoc builds)", ok: true, detail };
};

interface AppOptions {
  readonly identifier: string;
  readonly requireNotarized: boolean;
  readonly workDir: string;
}

const checkApp = async (appPath: string, options: AppOptions) => {
  const infoPlist = await readPlist(NodePath.join(appPath, "Contents/Info.plist"));
  const macosDir = NodePath.join(appPath, "Contents/MacOS");
  const binaries = NodeFS.readdirSync(macosDir).map((name) => NodePath.join(macosDir, name));
  const verify = await capture([
    "codesign",
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    appPath,
  ]);
  const signature = await capture(["codesign", "-dvvv", appPath]);
  const details = parseCodesignDetails(`${signature.stdout}\n${signature.stderr}`);
  const layout = resolveBundleLayout(appPath);
  const checks: MacCheck[] = [
    ...checkInfoPlist("app", infoPlist, options.identifier),
    checkMicrophoneUsage(infoPlist),
    ...(await Promise.all(binaries.map(checkExecutable))),
    ...(await Promise.all(binaries.map((binary) => checkEntitlements(binary, options.workDir)))),
    {
      label: "app passes codesign --verify --deep --strict",
      ok: verify.exitCode === 0,
      detail: lastLine(verify),
    },
    ...checkSignature("app", details, options.requireNotarized),
    await checkGatekeeper(appPath, options.requireNotarized),
    ...checkBundleLayout(layout),
    ...(await smokeBootServer(layout)),
  ];
  const executable = readBundleExecutable(infoPlist);
  const app: BundledApp = {
    version: readBundleVersion(infoPlist),
    executableSha256: executable === null ? null : fileSha256(NodePath.join(macosDir, executable)),
  };
  return { checks, app };
};

const detachVolume = async (mountPoint: string): Promise<MacCheck> => {
  const label = "disk image detaches cleanly";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await capture(["hdiutil", "detach", mountPoint, "-force"]);
    if (result.exitCode === 0) {
      NodeFS.rmdirSync(mountPoint);
      return { label, ok: true, detail: mountPoint };
    }
    await Bun.sleep(1_000 * attempt);
  }
  return { label, ok: false, detail: `still mounted at ${mountPoint}` };
};

// The app is copied off the volume before any check runs, so the image detaches right away.
const copyAppFromImage = async (dmg: string, workDir: string) => {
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
    const appEntry = entries.find(
      (entry) => entry.kind === "directory" && entry.name.endsWith(".app"),
    );
    const appPath = appEntry === undefined ? null : NodePath.join(workDir, "dmg", appEntry.name);
    if (appEntry !== undefined && appPath !== null) {
      NodeFS.mkdirSync(NodePath.dirname(appPath), { recursive: true });
      await captureChecked(["ditto", NodePath.join(mountPoint, appEntry.name), appPath]);
    }
    detached = await detachVolume(mountPoint);
    return { checks: [...checkVolumeEntries(entries), detached], appPath };
  } finally {
    if (detached === null) await detachVolume(mountPoint);
  }
};

const readArchivedApp = async (archive: string, workDir: string): Promise<BundledApp> => {
  const into = NodePath.join(workDir, "updater");
  NodeFS.mkdirSync(into);
  await captureChecked(["tar", "-xzf", archive, "-C", into]);
  const appName = NodeFS.readdirSync(into).find((name) => name.endsWith(".app"));
  if (appName === undefined) return { version: null, executableSha256: null };

  const infoPlist = await readPlist(NodePath.join(into, appName, "Contents/Info.plist"));
  const executable = readBundleExecutable(infoPlist);
  const binary =
    executable === null ? null : NodePath.join(into, appName, "Contents/MacOS", executable);
  return {
    version: readBundleVersion(infoPlist),
    executableSha256: binary === null ? null : fileSha256(binary),
  };
};

const findOptional = (dir: string, pattern: RegExp): string | null => {
  const matches = NodeFS.existsSync(dir)
    ? NodeFS.readdirSync(dir).filter((name) => pattern.test(name))
    : [];
  if (matches.length === 0) return null;
  if (matches.length > 1) {
    throw new Error(
      `Expected at most one file matching ${pattern} in ${dir}, found ${matches.length}.`,
    );
  }
  return NodePath.join(dir, matches[0]!);
};

const verifyDiskImage = (
  artifactsDir: string,
  options: Omit<AppOptions, "workDir"> & { readonly requireSignature: boolean },
) =>
  withPrivateTempDir("scuttle-macos-verify-", async (workDir): Promise<ReadonlyArray<MacCheck>> => {
    const dmg = findOne(artifactsDir, /\.dmg$/);
    const archive = options.requireSignature
      ? findOne(artifactsDir, /\.app\.tar\.gz$/)
      : findOptional(artifactsDir, /\.app\.tar\.gz$/);
    log(`=== Disk image: ${dmg} ===`);

    const imageCheck = await capture(["hdiutil", "verify", dmg]);
    const checks: MacCheck[] = [
      {
        label: "disk image checksum verifies",
        ok: imageCheck.exitCode === 0,
        detail: lastLine(imageCheck),
      },
      archive === null
        ? {
            label: "updater archive (.app.tar.gz)",
            ok: true,
            detail: "skipped (not created without --updater-artifacts)",
          }
        : checkSignatureFile(archive, options.requireSignature),
    ];
    const mounted = await copyAppFromImage(dmg, workDir);
    checks.push(...mounted.checks);
    if (mounted.appPath === null) return checks;

    const app = await checkApp(mounted.appPath, { ...options, workDir });
    if (archive === null) return [...checks, ...app.checks];

    const archived = await readArchivedApp(archive, workDir);
    return [...checks, ...app.checks, checkUpdaterArchive(app.app, archived)];
  });

const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      artifacts: { type: "string" },
      identifier: { type: "string", default: "dev.scuttle.app" },
      "require-signature": { type: "boolean", default: false },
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

  const checks = await verifyDiskImage(NodePath.resolve(values.artifacts ?? REPO_ARTIFACTS_DIR), {
    identifier: values.identifier,
    requireSignature: values["require-signature"],
    requireNotarized: values["require-notarized"],
  });
  return reportChecks(checks, "macOS disk image");
};

process.exitCode = await main(process.argv.slice(2));
