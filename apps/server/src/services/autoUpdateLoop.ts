import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { findCliReleaseAssets } from "./cliBinaryUpdate.ts";
import { compareSemver, type GithubReleaseInfo } from "./updateHelpers.ts";

export const DEFAULT_AUTO_UPDATE_INITIAL_DELAY_MS = 60_000;
export const DEFAULT_AUTO_UPDATE_INTERVAL_MS = 30 * 60_000;

export interface AutoUpdateLoopDeps {
  readonly scope: Scope.Scope;
  readonly initialDelayMs?: number;
  readonly intervalMs?: number;
  readonly isBusy: () => Effect.Effect<boolean>;
  /** True once a new Scuttle is on disk and this process only waits to be restarted. */
  readonly isInstalled: () => boolean;
  /** Run in order on every tick, each only while the server is idle. */
  readonly steps: ReadonlyArray<Effect.Effect<void>>;
}

/** Runs the update steps periodically while the server has no active turns or pending approvals. */
export const startAutoUpdateLoop = (deps: AutoUpdateLoopDeps) => {
  const initialDelayMs = deps.initialDelayMs ?? DEFAULT_AUTO_UPDATE_INITIAL_DELAY_MS;
  const intervalMs = deps.intervalMs ?? DEFAULT_AUTO_UPDATE_INTERVAL_MS;

  const tick = Effect.gen(function* () {
    for (const step of deps.steps) {
      if (deps.isInstalled() || (yield* deps.isBusy())) return;
      yield* step.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(`Automatic update check failed: ${Cause.pretty(cause)}`),
        ),
      );
    }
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

export interface CliAutoUpdateDeps {
  readonly currentVersion: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly isBusy: () => Effect.Effect<boolean>;
  readonly getLatestRelease: () => Promise<GithubReleaseInfo | null>;
  readonly applyBinaryUpdate: () => Effect.Effect<unknown, { readonly message: string }>;
}

/** Installs a newer standalone CLI binary from GitHub Releases. */
export const makeCliAutoUpdate = (deps: CliAutoUpdateDeps): Effect.Effect<void> => {
  let lastLoggedFailure: string | undefined;

  return Effect.gen(function* () {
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
};
