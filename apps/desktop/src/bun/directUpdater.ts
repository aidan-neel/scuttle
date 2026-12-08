import type { DesktopReleaseTrack } from "@scuttle/contracts";
import { validateArchiveEntries } from "@scuttle/shared/archiveEntries";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  compareVersion,
  type DirectRelease,
  fetchDirectRelease,
  fetchJson,
  isPrereleaseBuild,
  resolveFeedPlatform,
} from "./releaseFeed.ts";
import {
  launchRelaunchHelper,
  type SpawnDetached,
  spawnDetachedProcess,
} from "./updateRelaunch.ts";

export const DEFAULT_UPDATE_REPO = "aidan-neel/scuttle";
const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;
const MAC_MARKERS = ["Contents/MacOS/launcher", "Contents/Resources/version.json"] as const;
const WIN_MARKERS = ["bin/launcher.exe", "Resources/version.json"] as const;

const hasMarkers = (dir: string, markers: ReadonlyArray<string>): boolean =>
  markers.every((marker) => NodeFS.existsSync(NodePath.join(dir, marker)));

const isWritable = (dir: string): boolean => {
  try {
    NodeFS.accessSync(dir, NodeFS.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

export interface InstallTarget {
  readonly appPath: string;
  readonly blocker: string | null;
}

const isBundleRoot = (platform: NodeJS.Platform, dir: string): boolean =>
  platform === "darwin"
    ? dir.endsWith(".app") && hasMarkers(dir, MAC_MARKERS)
    : hasMarkers(dir, WIN_MARKERS);

const installBlocker = (platform: NodeJS.Platform, appPath: string): string | null => {
  const parent = NodePath.dirname(appPath);
  if (platform === "darwin") {
    if (appPath.startsWith("/Volumes/"))
      return "Scuttle is running from its disk image. Drag it into Applications, open it from there, then check again.";

    return isWritable(parent)
      ? null
      : `Scuttle can't write to ${parent}. Move Scuttle to Applications, then check again.`;
  }

  return isWritable(appPath) && isWritable(parent)
    ? null
    : `Scuttle can't write to ${appPath}. Give your account write access to that folder, then check again.`;
};

export const resolveInstallTarget = (
  platform: NodeJS.Platform,
  execPath: string,
): InstallTarget | null => {
  if (platform !== "darwin" && platform !== "win32") return null;

  let dir = NodePath.dirname(execPath);
  for (;;) {
    if (isBundleRoot(platform, dir))
      return { appPath: dir, blocker: installBlocker(platform, dir) };
    const parent = NodePath.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
};

const PayloadChecksum = Schema.Struct({ tarSha256: Schema.String, tarSize: Schema.Number });
const decodeChecksum = Schema.decodeUnknownOption(PayloadChecksum);

export interface DirectCheck {
  readonly version: string;
  readonly releaseUrl: string;
  readonly releaseNotes?: string;
  readonly available: boolean;
  readonly switchesTrack: boolean;
  readonly canAutoUpdate: boolean;
  readonly blocker: string | null;
}

export type CommandResult = {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
};
export type RunCommand = (cmd: ReadonlyArray<string>) => Promise<CommandResult>;

const runCommand: RunCommand = async (cmd) => {
  const proc = Bun.spawn([...cmd], { stdout: "pipe", stderr: "pipe", windowsHide: true });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { ok: code === 0, stdout, stderr };
};

export interface DirectUpdaterOptions {
  readonly repo: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly execPath: string;
  readonly userDataDir: string;
  readonly pid: number;
  readonly tarPath: string;
  readonly quit: () => void;
  readonly fetchFn?: typeof fetch;
  readonly run?: RunCommand;
  readonly spawnDetached?: SpawnDetached;
}

export interface DirectUpdater {
  readonly check: (
    currentVersion: string,
    track: DesktopReleaseTrack,
  ) => Promise<DirectCheck | null>;
  readonly download: (onProgress: (percent: number) => void) => Promise<void>;
  readonly apply: () => Promise<void>;
}

interface StagedUpdate {
  readonly stageRoot: string;
  readonly stagedApp: string;
  readonly targetApp: string;
}

const streamToFile = async (
  res: Response,
  path: string,
  onProgress: (percent: number) => void,
): Promise<void> => {
  const total = Number(res.headers.get("content-length") ?? 0);
  if (total > MAX_ARCHIVE_BYTES) throw new Error("The update archive is larger than expected.");
  if (res.body === null) throw new Error("The update download returned no data.");

  const writer = Bun.file(path).writer();
  let received = 0;
  let lastPercent = -1;
  try {
    for await (const chunk of res.body) {
      received += chunk.byteLength;
      if (received > MAX_ARCHIVE_BYTES)
        throw new Error("The update archive is larger than expected.");
      writer.write(chunk);
      const percent = total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : 0;
      if (percent !== lastPercent) {
        lastPercent = percent;
        onProgress(percent);
      }
    }
  } finally {
    await writer.end();
  }
};

const findStagedApp = (platform: NodeJS.Platform, extractDir: string): string | undefined =>
  NodeFS.readdirSync(extractDir)
    .map((name) => NodePath.join(extractDir, name))
    .find((dir) => isBundleRoot(platform, dir));

export const createDirectUpdater = (options: DirectUpdaterOptions): DirectUpdater => {
  const fetchFn = options.fetchFn ?? fetch;
  const run = options.run ?? runCommand;
  const feed = resolveFeedPlatform(options.platform, options.arch);
  let pending: { readonly release: DirectRelease; readonly target: InstallTarget } | null = null;
  let staged: StagedUpdate | null = null;

  const check = async (
    currentVersion: string,
    track: DesktopReleaseTrack,
  ): Promise<DirectCheck | null> => {
    const release = await fetchDirectRelease(options.repo, feed, track, fetchFn);
    if (release === null) return null;

    const cmp = compareVersion(currentVersion, release.version);
    const switchesTrack =
      track === "stable" && cmp !== null && cmp > 0 && isPrereleaseBuild(currentVersion);
    const available = (cmp !== null && cmp < 0) || switchesTrack;
    const target = resolveInstallTarget(options.platform, options.execPath);
    const blocker =
      target === null
        ? "In-app updates work in the installed Scuttle app on macOS and Windows."
        : !release.archiveUrl || !release.checksumUrl
          ? `Scuttle v${release.version} has no in-app update for this platform yet. Check again later.`
          : target.blocker;
    pending = available && blocker === null && target !== null ? { release, target } : null;

    return {
      version: release.version,
      releaseUrl: release.releaseUrl,
      ...(release.releaseNotes ? { releaseNotes: release.releaseNotes } : {}),
      available,
      switchesTrack: available && switchesTrack,
      canAutoUpdate: pending !== null,
      blocker,
    };
  };

  const fetchChecksum = async (url: string) => {
    const checksum = Option.getOrUndefined(decodeChecksum(await fetchJson(fetchFn, url)));
    if (checksum === undefined) throw new Error("Couldn't read the update checksum. Try again.");

    return checksum;
  };

  const download = async (onProgress: (percent: number) => void): Promise<void> => {
    if (pending === null)
      throw new Error("No one-click update is available. Check for updates first.");

    const { release, target } = pending;
    const { archiveUrl, checksumUrl } = release;
    if (!archiveUrl || !checksumUrl) throw new Error("The release has no update archive.");

    const stageRoot = NodePath.join(
      options.userDataDir,
      "updates",
      encodeURIComponent(release.version),
    );
    NodeFS.rmSync(stageRoot, { recursive: true, force: true });
    NodeFS.mkdirSync(stageRoot, { recursive: true });
    try {
      const res = await fetchFn(archiveUrl, {
        headers: { "User-Agent": "scuttle-desktop-updater" },
      });
      if (!res.ok) throw new Error(`The update download failed (HTTP ${res.status}).`);
      const archivePath = NodePath.join(stageRoot, "update.tar.zst");
      await streamToFile(res, archivePath, onProgress);

      const expected = await fetchChecksum(checksumUrl);
      const tar = Bun.zstdDecompressSync(await Bun.file(archivePath).bytes());
      const sha256 = new Bun.CryptoHasher("sha256").update(tar).digest("hex");
      if (tar.byteLength !== expected.tarSize || sha256 !== expected.tarSha256.toLowerCase()) {
        throw new Error("The downloaded update failed its checksum. Try again.");
      }
      const tarPath = NodePath.join(stageRoot, "update.tar");
      NodeFS.writeFileSync(tarPath, tar);
      NodeFS.rmSync(archivePath, { force: true });

      const listing = await run([options.tarPath, "-tf", tarPath]);
      if (!listing.ok || !validateArchiveEntries(listing.stdout)) {
        throw new Error("The update archive has unsafe or unreadable entries.");
      }
      const extractDir = NodePath.join(stageRoot, "extract");
      NodeFS.mkdirSync(extractDir);
      const extracted = await run([options.tarPath, "-xf", tarPath, "-C", extractDir]);
      if (!extracted.ok) throw new Error(`Couldn't unpack the update: ${extracted.stderr.trim()}`);
      NodeFS.rmSync(tarPath, { force: true });

      const stagedApp = findStagedApp(options.platform, extractDir);
      if (stagedApp === undefined) throw new Error("The update archive doesn't contain Scuttle.");
      staged = { stageRoot, stagedApp, targetApp: target.appPath };
      onProgress(100);
    } catch (error) {
      NodeFS.rmSync(stageRoot, { recursive: true, force: true });
      throw error;
    }
  };

  const apply = async (): Promise<void> => {
    if (staged === null) throw new Error("No update is downloaded yet.");
    if (options.platform !== "darwin" && options.platform !== "win32") {
      throw new Error("One-click updates aren't supported on this platform.");
    }

    launchRelaunchHelper(
      { platform: options.platform, pid: options.pid, ...staged },
      NodePath.join(options.userDataDir, "updates"),
      options.spawnDetached ?? spawnDetachedProcess,
    );
    options.quit();
  };

  return { check, download, apply };
};

export const defaultTarPath = (platform: NodeJS.Platform, systemRoot: string | undefined): string =>
  platform === "win32"
    ? NodePath.win32.join(systemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "/usr/bin/tar";
