import { validateArchiveEntries } from "@scuttle/shared/archiveEntries";
import { omitUndefined } from "@scuttle/shared/object";
import { isWebReloadNeeded } from "@scuttle/shared/webBuildId";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { AppUpdateComponentStatus } from "@scuttle/contracts";
import { findCliReleaseAssets } from "./cliBinaryUpdate.ts";
import {
  type CommandRunner,
  compareSemver,
  computeWebBuildId,
  type GithubReleaseInfo,
  inspectLocalGitCheckout,
} from "./updateHelpers.ts";

const MAX_WEB_ARCHIVE_BYTES = 100 * 1024 * 1024;

export const buildDesktopReleaseStatus = (
  currentVersion: string,
  release: GithubReleaseInfo | null,
  checkedAt: string,
): AppUpdateComponentStatus => {
  if (release === null) {
    return {
      component: "desktop",
      currentVersion,
      status: "up-to-date",
      canSelfUpdate: false,
      source: "github-release",
      message: "No published Scuttle release found yet.",
      checkedAt,
    };
  }
  const cmp = compareSemver(currentVersion, release.version);
  const available = cmp !== null && cmp < 0;
  return {
    component: "desktop",
    currentVersion,
    latestVersion: release.version,
    status: available ? "available" : "up-to-date",
    canSelfUpdate: false,
    source: "github-release",
    releaseUrl: release.releaseUrl,
    ...omitUndefined({
      releaseNotes: release.releaseNotes || undefined,
      publishedAt: release.publishedAt || undefined,
    }),
    message: available
      ? `Scuttle ${release.tagName} is available.`
      : `Running latest version (${currentVersion}).`,
    checkedAt,
  };
};

export const buildWebUpdateStatus = async (opts: {
  readonly currentVersion: string;
  readonly activeWebDistDir: string | undefined;
  readonly repoRoot: string;
  readonly release: GithubReleaseInfo | null;
  readonly clientBuildId: string | undefined;
  readonly refresh: boolean;
  readonly checkedAt: string;
  readonly runner: CommandRunner;
  readonly cliBinaryPath?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly installedBinaryVersion?: string;
}): Promise<AppUpdateComponentStatus> => {
  const {
    currentVersion,
    activeWebDistDir,
    repoRoot,
    release,
    clientBuildId,
    refresh,
    checkedAt,
    runner,
    cliBinaryPath,
    platform = process.platform,
    arch = process.arch,
    installedBinaryVersion,
  } = opts;
  const serverBuildId = computeWebBuildId(activeWebDistDir);

  if (
    installedBinaryVersion !== undefined &&
    (compareSemver(currentVersion, installedBinaryVersion) ?? 0) < 0 &&
    (release === null || (compareSemver(installedBinaryVersion, release.version) ?? 0) >= 0)
  ) {
    return {
      component: "web",
      currentVersion,
      latestVersion: installedBinaryVersion,
      status: "reload-required",
      canSelfUpdate: false,
      source: "github-release",
      currentBuildId: clientBuildId ?? serverBuildId,
      latestBuildId: serverBuildId,
      message: `Scuttle v${installedBinaryVersion} is installed. Restart to use it.`,
      checkedAt,
    };
  }

  if (isWebReloadNeeded(clientBuildId, serverBuildId)) {
    return {
      component: "web",
      currentVersion,
      latestVersion: currentVersion,
      status: "reload-required",
      canSelfUpdate: true,
      source: "web-reload",
      currentBuildId: clientBuildId,
      latestBuildId: serverBuildId,
      message: "A newer version of Scuttle is ready. Reload to update.",
      checkedAt,
    };
  }

  if (release !== null) {
    const cmp = compareSemver(currentVersion, release.version);
    if (cmp !== null && cmp < 0) {
      const cliAssets =
        cliBinaryPath !== undefined ? findCliReleaseAssets(release, platform, arch) : null;
      const canSelfUpdate = cliAssets !== null || release.webAssetUrl !== undefined;

      return {
        component: "web",
        currentVersion,
        latestVersion: release.version,
        status: "available",
        canSelfUpdate,
        source: "github-release",
        currentBuildId: clientBuildId ?? serverBuildId,
        latestBuildId: serverBuildId,
        releaseUrl: release.releaseUrl,
        ...omitUndefined({
          releaseNotes: release.releaseNotes || undefined,
          publishedAt: release.publishedAt || undefined,
        }),
        message:
          cliAssets !== null
            ? `Scuttle ${release.tagName} can be installed automatically.`
            : release.webAssetUrl
              ? `Scuttle ${release.tagName} can be installed directly.`
              : `Release ${release.tagName} is available on GitHub.`,
        checkedAt,
      };
    }
  }

  const git = await inspectLocalGitCheckout(repoRoot, runner, refresh);
  if (git.isGitRepo) {
    const hasRemoteUpdates = git.behindCount > 0;
    return {
      component: "web",
      currentVersion,
      latestVersion: currentVersion,
      status: hasRemoteUpdates ? "available" : "up-to-date",
      canSelfUpdate: hasRemoteUpdates && git.clean,
      source: "git-checkout",
      currentBuildId: clientBuildId ?? serverBuildId,
      latestBuildId: serverBuildId,
      commitsBehind: git.behindCount,
      message: hasRemoteUpdates
        ? git.clean
          ? `${git.behindCount} new commit${git.behindCount === 1 ? "" : "s"} on ${git.branch ?? "upstream"}.`
          : `${git.behindCount} commit${git.behindCount === 1 ? "" : "s"} behind upstream (local edits present).`
        : `Up to date on ${git.branch ?? "local checkout"}.`,
      checkedAt,
    };
  }

  return {
    component: "web",
    currentVersion,
    ...(release ? { latestVersion: release.version, releaseUrl: release.releaseUrl } : {}),
    status: "up-to-date",
    canSelfUpdate: false,
    source: release ? "github-release" : "local",
    currentBuildId: clientBuildId ?? serverBuildId,
    latestBuildId: serverBuildId,
    message: "Scuttle is up to date.",
    checkedAt,
  };
};

export const installWebBundleArchive = async (opts: {
  readonly assetUrl: string;
  readonly version: string;
  readonly dataDir: string;
  readonly fetchFn: typeof fetch;
  readonly runner: CommandRunner;
}): Promise<string> => {
  const { assetUrl, version, dataDir, fetchFn, runner } = opts;
  const targetDir = NodePath.join(
    NodePath.resolve(dataDir),
    "web-dist",
    encodeURIComponent(version),
  );
  const stagingDir = `${targetDir}.staging-${process.pid}-${Date.now()}`;
  const extractDir = NodePath.join(stagingDir, "extract");
  NodeFS.mkdirSync(extractDir, { recursive: true });
  try {
    const response = await fetchFn(assetUrl, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Web bundle download failed (HTTP ${response.status}).`);
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > MAX_WEB_ARCHIVE_BYTES) throw new Error("Web bundle archive too large.");
    const archivePath = NodePath.join(stagingDir, "web.archive");
    NodeFS.writeFileSync(archivePath, buf);
    const isZip = new URL(assetUrl).pathname.toLowerCase().endsWith(".zip");
    const listCmd: readonly [string, ...string[]] = isZip
      ? ["unzip", "-Z1", archivePath]
      : ["tar", "-tzf", archivePath];
    const listing = await runner(listCmd, { timeoutMs: 30_000 });
    if (!listing.ok || !validateArchiveEntries(listing.stdout)) {
      throw new Error("Web bundle archive failed safety validation.");
    }
    const extractCmd: readonly [string, ...string[]] = isZip
      ? ["unzip", "-q", archivePath, "-d", extractDir]
      : ["tar", "-xzf", archivePath, "-C", extractDir];
    const ext = await runner(extractCmd, { timeoutMs: 60_000 });
    if (!ext.ok) throw new Error(`Failed to extract web bundle: ${ext.stderr}`);
    if (!NodeFS.existsSync(NodePath.join(extractDir, "index.html"))) {
      throw new Error("Web bundle archive is missing index.html.");
    }
    NodeFS.rmSync(targetDir, { recursive: true, force: true });
    NodeFS.mkdirSync(NodePath.dirname(targetDir), { recursive: true });
    NodeFS.renameSync(extractDir, targetDir);
    return targetDir;
  } finally {
    NodeFS.rmSync(stagingDir, { recursive: true, force: true });
  }
};

export const pullAndRebuildGitWeb = async (
  repoRoot: string,
  runner: CommandRunner,
): Promise<string | undefined> => {
  const pull = await runner(["git", "pull", "--ff-only"], { cwd: repoRoot, timeoutMs: 60_000 });
  if (!pull.ok) throw new Error(`git pull failed: ${pull.stderr || pull.stdout}`);

  const build = await runner(["bun", "--filter", "@scuttle/web", "build"], {
    cwd: repoRoot,
    timeoutMs: 180_000,
  });
  if (!build.ok) throw new Error(`Web rebuild failed: ${build.stderr || build.stdout}`);

  const builtDir = NodePath.join(repoRoot, "apps/web/dist");

  return NodeFS.existsSync(NodePath.join(builtDir, "index.html")) ? builtDir : undefined;
};
