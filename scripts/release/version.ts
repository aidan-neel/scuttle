import * as Semver from "semver";

export const RELEASE_BUMPS = [
  "patch",
  "minor",
  "major",
  "prepatch",
  "preminor",
  "premajor",
  "prerelease",
] as const;

type ReleaseBump = (typeof RELEASE_BUMPS)[number];

export interface WorkspaceManifest {
  readonly path: string;
  readonly version: string | null;
}

const isReleaseBump = (value: string): value is ReleaseBump =>
  RELEASE_BUMPS.some((bump) => bump === value);

export const parseReleaseTag = (tag: string): string => {
  const version = tag.startsWith("v") ? tag.slice(1) : null;
  if (version === null || Semver.valid(version) !== version) {
    throw new Error(`Release tag "${tag}" must be "v" followed by a semver version, like v1.2.3.`);
  }
  return version;
};

/** The branch nightly builds come from, and the tag of the one rolling release they share. */
export const NIGHTLY_TAG = "nightly";

const NIGHTLY_VERSION = /^\d+\.\d+\.\d+-nightly\.\d+\.\d{8}$/;

export const parseNightlyVersion = (version: string): string => {
  if (!NIGHTLY_VERSION.test(version) || Semver.valid(version) !== version) {
    throw new Error(`"${version}" is not a nightly version like 1.2.4-nightly.42.20270102.`);
  }
  return version;
};

export const isPrereleaseVersion = (version: string): boolean =>
  Semver.prerelease(version) !== null;

export const nextReleaseVersion = (current: string, target: string, preid: string): string => {
  if (Semver.valid(current) !== current) {
    throw new Error(`Current version "${current}" is not a valid semver version.`);
  }
  const next = isReleaseBump(target)
    ? Semver.inc(current, target, preid)
    : target.startsWith("v")
      ? target.slice(1)
      : target;
  if (next === null) throw new Error(`Cannot apply a ${target} bump to ${current}.`);
  if (Semver.valid(next) !== next) {
    throw new Error(
      `"${target}" is not a version or a bump. Use ${RELEASE_BUMPS.join(", ")}, or a version like 1.2.3.`,
    );
  }
  if (!Semver.gt(next, current)) {
    throw new Error(`Version ${next} must be newer than the current version ${current}.`);
  }
  return next;
};

const VERSION_FIELD = /^(\s*"version"\s*:\s*")[^"]*(")/mu;

export const setManifestVersion = (manifest: string, version: string): string => {
  if (!VERSION_FIELD.test(manifest)) {
    throw new Error('Manifest has no "version" field to update.');
  }
  return manifest.replace(VERSION_FIELD, `$1${version}$2`);
};

const packageSection = (toml: string): { readonly start: number; readonly end: number } | null => {
  const header = /^\[package\][ \t]*$/m.exec(toml);
  if (header === null) return null;
  const start = header.index + header[0].length;
  const next = /^\[/m.exec(toml.slice(start));
  return { start, end: next === null ? toml.length : start + next.index };
};

const CARGO_VERSION_FIELD = /^(version\s*=\s*")([^"]*)(")/m;

export const readCargoPackageVersion = (toml: string): string | null => {
  const section = packageSection(toml);
  if (section === null) return null;
  return CARGO_VERSION_FIELD.exec(toml.slice(section.start, section.end))?.[2] ?? null;
};

export const setCargoPackageVersion = (toml: string, version: string): string => {
  const section = packageSection(toml);
  const body = section === null ? "" : toml.slice(section.start, section.end);
  if (section === null || !CARGO_VERSION_FIELD.test(body)) {
    throw new Error(
      'Cargo.toml has no [package] version = "..." line to update. Set an explicit version instead of version.workspace.',
    );
  }
  const updated = body.replace(CARGO_VERSION_FIELD, `$1${version}$3`);
  return `${toml.slice(0, section.start)}${updated}${toml.slice(section.end)}`;
};

export const setCargoLockVersion = (lock: string, packageName: string, version: string): string => {
  const entry = new RegExp(`^(name = "${packageName}"\\r?\\nversion = ")[^"]*(")`, "m");
  if (!entry.test(lock)) throw new Error(`Cargo.lock has no ${packageName} package to update.`);
  return lock.replace(entry, `$1${version}$2`);
};

export const releaseVersionProblems = (
  tag: string,
  isPrerelease: boolean | null,
  manifests: readonly WorkspaceManifest[],
): readonly string[] => {
  let version: string;
  try {
    version = parseReleaseTag(tag);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  const problems: string[] = [];
  for (const manifest of manifests) {
    if (manifest.version !== version) {
      problems.push(
        `${manifest.path} has version ${manifest.version ?? "(none)"}, but the release is ${tag}. Run \`bun run release ${version}\` to sync every package.`,
      );
    }
  }
  if (isPrerelease !== null && isPrerelease !== isPrereleaseVersion(version)) {
    problems.push(
      isPrerelease
        ? `${tag} is marked as a prerelease but has no prerelease suffix. Use a version like ${version}-rc.1, or clear the prerelease flag.`
        : `${tag} has a prerelease suffix but is not marked as a prerelease. Mark the GitHub Release as a prerelease so it never becomes the latest stable update.`,
    );
  }
  return problems;
};
