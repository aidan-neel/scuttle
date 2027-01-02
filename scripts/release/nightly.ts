import { parseArgs } from "node:util";
import * as Semver from "semver";
import { parseUpdaterManifest } from "./updater.ts";
import { parseNightlyVersion } from "./version.ts";
import {
  DESKTOP_MANIFEST,
  readWorkspaceManifests,
  releaseVersionPaths,
  writeCargoLockVersion,
  writeReleaseVersion,
} from "./workspace.ts";

const USAGE = `Usage:
  bun scripts/release/nightly.ts version --run-number <n>
      Print version=<next nightly version> from the repo's version, today's UTC date, and the run.
  bun scripts/release/nightly.ts stamp --version <nightly version>
      Write that version into every package, the Tauri files, and Cargo.lock. For CI; don't commit it.
  bun scripts/release/nightly.ts check --version <nightly version>
      Read the live latest.json from stdin and print its version only if the candidate is newer.
  bun scripts/release/nightly.ts stale --version <nightly version> [--previous <live version>]
      Read the nightly release's asset names from stdin and print the ones to delete.`;

/**
 * A nightly of X.Y.Z is a prerelease of X.Y.(Z+1): `X.Y.Z-nightly` sorts below X.Y.Z, so Stable
 * users could never switch to it. Put the run first so an older rerun stays older after midnight.
 */
export const nightlyVersion = (base: string, date: Date, runNumber: number): string => {
  const parsed = Semver.parse(base);
  if (parsed === null) throw new Error(`Base version "${base}" is not a valid semver version.`);
  if (!Number.isSafeInteger(runNumber) || runNumber < 1) {
    throw new Error(`The run number must be a positive integer, not ${runNumber}.`);
  }
  const day = date.toISOString().slice(0, 10).replaceAll("-", "");
  const { major, minor, patch } = parsed;
  return parseNightlyVersion(`${major}.${minor}.${patch + 1}-nightly.${runNumber}.${day}`);
};

const ASSET_VERSION = /^Scuttle_(\d+\.\d+\.\d+-nightly\.\d+\.\d{8})_/;

const assetVersion = (asset: string): string | null => ASSET_VERSION.exec(asset)?.[1] ?? null;

const checkVersion = async (candidate: string): Promise<void> => {
  const manifest = parseUpdaterManifest(JSON.parse(await Bun.stdin.text()));
  const live = parseNightlyVersion(manifest.version);
  if (!Semver.gt(candidate, live)) {
    throw new Error(`Nightly ${candidate} must be newer than the live version ${live}.`);
  }
  console.log(live);
};

// A partial upload can be newer than the last build actually served to clients.
export const staleNightlyAssets = (
  assets: readonly string[],
  currentVersion: string,
  previousVersion: string | undefined,
): readonly string[] =>
  assets.filter((asset) => {
    const version = assetVersion(asset);
    return version !== null && version !== previousVersion && Semver.lt(version, currentVersion);
  });

const printVersion = (runNumber: string | undefined): void => {
  const base = readWorkspaceManifests().find(({ path }) => path === DESKTOP_MANIFEST)?.version;
  if (!base) throw new Error(`${DESKTOP_MANIFEST} has no version.`);
  console.log(`version=${nightlyVersion(base, new Date(), Number(runNumber))}`);
};

const stamp = (version: string): void => {
  for (const path of releaseVersionPaths()) writeReleaseVersion(path, version);
  writeCargoLockVersion(version);
  console.log(`Stamped ${version}.`);
};

const printStaleAssets = async (version: string, previous: string | undefined): Promise<void> => {
  const assets = (await Bun.stdin.text()).split(/\r?\n/).filter((name) => name !== "");
  for (const asset of staleNightlyAssets(assets, version, previous)) console.log(asset);
};

const main = async (): Promise<void> => {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      version: { type: "string" },
      "run-number": { type: "string" },
      previous: { type: "string" },
    },
  });
  const [command] = positionals;
  if (command === "version") return printVersion(values["run-number"]);

  const version = parseNightlyVersion(values.version ?? "");
  if (command === "stamp") return stamp(version);
  if (command === "check") return checkVersion(version);
  if (command === "stale") return printStaleAssets(version, values.previous);
  throw new Error(`Unknown command "${command ?? ""}".\n\n${USAGE}`);
};

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
