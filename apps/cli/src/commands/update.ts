import {
  findCliReleaseAssets,
  installCliBinary,
} from "../../../server/src/services/cliBinaryUpdate.ts";
import {
  compareSemver,
  fetchLatestGithubRelease,
} from "../../../server/src/services/updateHelpers.ts";
import { type CliDeps, say, warn } from "../deps.ts";
import { serviceManager } from "../service/manager.ts";

const DEFAULT_REPO = "aidan-neel/scuttle";

export async function updateCommand(
  deps: CliDeps,
  options: { readonly check: boolean },
): Promise<number> {
  const repo = deps.env.SCUTTLE_UPDATE_REPO?.trim() || DEFAULT_REPO;
  const release = await fetchLatestGithubRelease(repo, deps.fetch);

  if (release === null) {
    warn(deps, `Could not check for updates from ${repo}. Check your network and try again.`);

    return 1;
  }

  const cmp = compareSemver(deps.version, release.version);
  if (cmp !== null && cmp >= 0) {
    say(deps, `Scuttle v${deps.version} is already up to date.`);

    return 0;
  }

  if (options.check) {
    say(deps, `Scuttle v${release.version} is available (currently v${deps.version}).`);

    return 0;
  }

  const binaryPath = deps.selfCommand[0];
  if (deps.selfCommand.length !== 1 || !binaryPath) {
    warn(deps, "Running from source; update your checkout with `git pull` instead.");

    return 1;
  }

  const assets = findCliReleaseAssets(release, deps.platform, deps.arch);
  if (assets === null) {
    warn(deps, `No prebuilt CLI binary for ${deps.platform}-${deps.arch} in ${release.tagName}.`);

    return 1;
  }

  say(deps, `Downloading Scuttle v${release.version}...`);

  try {
    await installCliBinary({
      binaryPath,
      assetName: assets.assetName,
      assetUrl: assets.assetUrl,
      sha256SumsUrl: assets.sha256SumsUrl,
      version: release.version,
      fetchFn: deps.fetch,
      platform: deps.platform,
    });
  } catch (error) {
    warn(deps, `Update failed: ${error instanceof Error ? error.message : String(error)}`);

    return 1;
  }

  say(deps, `✓ Updated Scuttle from v${deps.version} to v${release.version}.`);

  const manager = serviceManager(deps);
  if (manager !== null) {
    const state = await manager.status();
    if (state.kind === "running") {
      const restarted = await manager.restart();
      if (restarted.kind === "restarted") {
        say(deps, "✓ Restarted background service.");
      } else if (restarted.kind === "failed") {
        warn(deps, `Could not restart the background service: ${restarted.reason}`);
      }
    }
  }

  return 0;
}
