import type { DesktopReleaseTrack } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;
const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u;
const NUMERIC_RE = /^\d+$/u;
const PRERELEASE_PAGE_SIZE = 10;

const comparePrerelease = (left: string, right: string): number => {
  const a = left.split(".");
  const b = right.split(".");
  for (let idx = 0; idx < Math.max(a.length, b.length); idx++) {
    const ai = a[idx];
    const bi = b[idx];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;

    const aNumeric = NUMERIC_RE.test(ai);
    const bNumeric = NUMERIC_RE.test(bi);
    if (aNumeric && bNumeric) return Number(ai) < Number(bi) ? -1 : 1;
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;

    return ai < bi ? -1 : 1;
  }

  return 0;
};

export const compareVersion = (left: string, right: string): number | null => {
  const a = SEMVER_RE.exec(left.trim());
  const b = SEMVER_RE.exec(right.trim());
  if (!a || !b) return null;

  for (const idx of [1, 2, 3] as const) {
    const an = Number(a[idx]);
    const bn = Number(b[idx]);
    if (an !== bn) return an < bn ? -1 : 1;
  }

  const ap = a[4] ?? "";
  const bp = b[4] ?? "";
  if (ap === bp) return 0;
  if (ap === "") return 1;
  if (bp === "") return -1;

  return comparePrerelease(ap, bp);
};

export const isPrereleaseBuild = (version: string): boolean => {
  const suffix = SEMVER_RE.exec(version.trim())?.[4];

  return suffix !== undefined && !suffix.startsWith("dev");
};

export const defaultReleaseTrack = (installedVersion: string): DesktopReleaseTrack =>
  isPrereleaseBuild(installedVersion) ? "prerelease" : "stable";

export type FeedPlatform = "macos-arm64" | "win-x64";

export const resolveFeedPlatform = (
  platform: NodeJS.Platform,
  arch: string,
): FeedPlatform | null => {
  if (platform === "darwin" && arch === "arm64") return "macos-arm64";
  if (platform === "win32" && arch === "x64") return "win-x64";

  return null;
};

const defaultArchiveName = (feed: FeedPlatform): string =>
  feed === "macos-arm64"
    ? "stable-macos-arm64-Scuttle.app.tar.zst"
    : "stable-win-x64-Scuttle.tar.zst";

const UpdateFeed = Schema.Struct({
  version: Schema.optionalKey(Schema.String),
  artifact: Schema.optionalKey(Schema.Struct({ file: Schema.String })),
});

const ReleaseAsset = Schema.Struct({ name: Schema.String, browser_download_url: Schema.String });

const GithubRelease = Schema.Struct({
  tag_name: Schema.String,
  html_url: Schema.String,
  draft: Schema.optionalKey(Schema.Boolean),
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  assets: Schema.optionalKey(Schema.Array(ReleaseAsset)),
});
type GithubRelease = typeof GithubRelease.Type;

const decodeFeed = Schema.decodeUnknownOption(UpdateFeed);
const decodeRelease = Schema.decodeUnknownOption(GithubRelease);
const decodeReleaseList = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));

export interface DirectRelease {
  readonly version: string;
  readonly releaseUrl: string;
  readonly releaseNotes?: string;
  readonly archiveUrl?: string;
  readonly checksumUrl?: string;
}

export const fetchJson = async (fetchFn: typeof fetch, url: string): Promise<unknown> => {
  try {
    const res = await fetchFn(url, {
      signal: AbortSignal.timeout(10_000),
      headers: { Accept: "application/json", "User-Agent": "scuttle-desktop-updater" },
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
};

const releaseVersion = (release: GithubRelease): string =>
  release.tag_name.trim().replace(/^v/u, "");

const withNotes = (release: GithubRelease | undefined) => {
  const notes = release?.body?.trim();

  return notes ? { releaseNotes: notes.slice(0, 1200) } : {};
};

const fetchStableRelease = async (
  repo: string,
  feed: FeedPlatform | null,
  fetchFn: typeof fetch,
): Promise<DirectRelease | null> => {
  const downloadBase = `https://github.com/${repo}/releases/latest/download`;
  const [rawFeed, rawRelease] = await Promise.all([
    feed === null ? null : fetchJson(fetchFn, `${downloadBase}/stable-${feed}-update.json`),
    fetchJson(fetchFn, `https://api.github.com/repos/${repo}/releases/latest`),
  ]);
  const feedInfo = Option.getOrUndefined(decodeFeed(rawFeed));
  const release = Option.getOrUndefined(decodeRelease(rawRelease));
  const version =
    feedInfo?.version?.trim() || (release === undefined ? "" : releaseVersion(release));
  if (!version) return null;

  const assetUrl = (name: string) =>
    release?.assets?.find((asset) => asset.name === name)?.browser_download_url ??
    (feedInfo === undefined ? undefined : `${downloadBase}/${name}`);
  const archiveName = feedInfo?.artifact?.file ?? (feed === null ? null : defaultArchiveName(feed));
  const archiveUrl = archiveName === null ? undefined : assetUrl(archiveName);
  const checksumUrl = feed === null ? undefined : assetUrl(`stable-${feed}-checksum.json`);

  return {
    version,
    releaseUrl: release?.html_url ?? `https://github.com/${repo}/releases/latest`,
    ...withNotes(release),
    ...(archiveUrl ? { archiveUrl } : {}),
    ...(checksumUrl ? { checksumUrl } : {}),
  };
};

const newestRelease = (releases: ReadonlyArray<GithubRelease>): GithubRelease | undefined =>
  releases
    .filter((release) => release.draft !== true && SEMVER_RE.test(releaseVersion(release)))
    .reduce<GithubRelease | undefined>(
      (best, release) =>
        best === undefined ||
        (compareVersion(releaseVersion(best), releaseVersion(release)) ?? 0) < 0
          ? release
          : best,
      undefined,
    );

const fetchNewestRelease = async (
  repo: string,
  feed: FeedPlatform | null,
  fetchFn: typeof fetch,
): Promise<DirectRelease | null> => {
  const url = `https://api.github.com/repos/${repo}/releases?per_page=${PRERELEASE_PAGE_SIZE}`;
  const list = Option.getOrElse(decodeReleaseList(await fetchJson(fetchFn, url)), () => []);
  const releases = list.flatMap((raw) => Option.toArray(decodeRelease(raw)));
  const release = newestRelease(releases);
  if (release === undefined) return null;

  const assetUrl = (pattern: RegExp) =>
    release.assets?.find((asset) => pattern.test(asset.name))?.browser_download_url;
  const archiveUrl =
    feed === null ? undefined : assetUrl(new RegExp(`^[a-z]+-${feed}-Scuttle.*\\.tar\\.zst$`, "u"));
  const checksumUrl =
    feed === null ? undefined : assetUrl(new RegExp(`^[a-z]+-${feed}-checksum\\.json$`, "u"));

  return {
    version: releaseVersion(release),
    releaseUrl: release.html_url,
    ...withNotes(release),
    ...(archiveUrl ? { archiveUrl } : {}),
    ...(checksumUrl ? { checksumUrl } : {}),
  };
};

export const fetchDirectRelease = (
  repo: string,
  feed: FeedPlatform | null,
  track: DesktopReleaseTrack,
  fetchFn: typeof fetch,
): Promise<DirectRelease | null> => {
  if (!REPO_RE.test(repo)) return Promise.resolve(null);

  return track === "stable"
    ? fetchStableRelease(repo, feed, fetchFn)
    : fetchNewestRelease(repo, feed, fetchFn);
};
