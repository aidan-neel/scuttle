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

export type ReleaseBump = (typeof RELEASE_BUMPS)[number];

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

export const isPrereleaseVersion = (version: string): boolean =>
  Semver.prerelease(version) !== null;

export const nextReleaseVersion = (current: string, target: string, preid: string): string => {
  if (Semver.valid(current) !== current) {
    throw new Error(`Current version "${current}" is not a valid semver version.`);
  }
  if (isReleaseBump(target)) {
    const next = Semver.inc(current, target, preid);
    if (next === null) throw new Error(`Cannot apply a ${target} bump to ${current}.`);
    return next;
  }
  const explicit = target.startsWith("v") ? target.slice(1) : target;
  if (Semver.valid(explicit) !== explicit) {
    throw new Error(
      `"${target}" is not a version or a bump. Use ${RELEASE_BUMPS.join(", ")}, or a version like 1.2.3.`,
    );
  }
  if (!Semver.gt(explicit, current)) {
    throw new Error(`Version ${explicit} must be newer than the current version ${current}.`);
  }
  return explicit;
};

const VERSION_FIELD = /^(\s*"version"\s*:\s*")[^"]*(")/mu;

export const setManifestVersion = (manifest: string, version: string): string => {
  if (!VERSION_FIELD.test(manifest)) {
    throw new Error('Manifest has no "version" field to update.');
  }
  return manifest.replace(VERSION_FIELD, `$1${version}$2`);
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
