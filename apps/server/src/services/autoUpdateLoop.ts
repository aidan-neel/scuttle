import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { findCliReleaseAssets } from "./cliBinaryUpdate.ts";
import { compareSemver, type GithubReleaseInfo } from "./updateHelpers.ts";

export const DEFAULT_AUTO_UPDATE_INITIAL_DELAY_MS = 60_000;
export const DEFAULT_AUTO_UPDATE_INTERVAL_MS = 30 * 60_000;

export interface AutoUpdateLoopDeps {
  readonly scope: Scope.Scope;
  readonly currentVersion: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly initialDelayMs?: number;
  readonly intervalMs?: number;
  readonly isBusy: () => Effect.Effect<boolean>;
  readonly isInstalled: () => boolean;
  readonly getLatestRelease: () => Promise<GithubReleaseInfo | null>;
  readonly applyBinaryUpdate: () => Effect.Effect<unknown, { readonly message: string }>;
}

/**
 * Periodically checks GitHub Releases for a newer standalone CLI binary and installs it while the
 * server has no active turns or pending approvals.
 */
export const startCliAutoUpdateLoop = (deps: AutoUpdateLoopDeps) => {
  const initialDelayMs = deps.initialDelayMs ?? DEFAULT_AUTO_UPDATE_INITIAL_DELAY_MS;
  const intervalMs = deps.intervalMs ?? DEFAULT_AUTO_UPDATE_INTERVAL_MS;
  let lastLoggedFailure: string | undefined;

  const tick = Effect.gen(function* () {
    if (deps.isInstalled()) return;
    if (yield* deps.isBusy()) return;

    const release = yield* Effect.promise(() => deps.getLatestRelease());
    if (release === null) return;
    if ((compareSemver(deps.currentVersion, release.version) ?? 0) >= 0) return;
    if (findCliReleaseAssets(release, deps.platform, deps.arch) === null) return;
    if (yield* deps.isBusy()) return;

    yield* deps.applyBinaryUpdate().pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          lastLoggedFailure = undefined;
        }),
      ),
      Effect.catch((error) => {
        const key = `${release.version}:${error.message}`;
        if (lastLoggedFailure === key) return Effect.void;
        lastLoggedFailure = key;

        return Effect.logWarning(
          `Automatic Scuttle update to v${release.version} failed: ${error.message}`,
        );
      }),
    );
  });

  const loop = Effect.gen(function* () {
    if (initialDelayMs > 0) yield* Effect.sleep(Duration.millis(initialDelayMs));

    while (!deps.isInstalled()) {
      yield* tick;
      if (deps.isInstalled()) return;
      yield* Effect.sleep(Duration.millis(intervalMs));
    }
  });

  return loop.pipe(Effect.forkIn(deps.scope));
};
