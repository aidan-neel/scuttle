import type { ProviderSnapshot, ProviderUpdateStatus } from "@scuttle/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { isAnyCliUpdating, isCliRunningTurns } from "../providers/cliUpdateGate.ts";
import { isInNpmRoot } from "./providerInstall.ts";
import type * as ProviderService from "./ProviderService.ts";
import type { makeProviderUpdater } from "./providerUpdater.ts";
import type { CommandRunner } from "./updateHelpers.ts";

const RETRY_AFTER_MS = Duration.toMillis(Duration.hours(24));

interface FailedUpdate {
  readonly version: string;
  readonly retryAt: number;
}

export interface ProviderAutoUpdateDeps {
  readonly providers: Pick<
    ProviderService.ProviderService["Service"],
    "listSnapshots" | "refreshOne"
  >;
  readonly updater: Pick<
    ReturnType<typeof makeProviderUpdater<{ readonly message: string }>>,
    "checkAll" | "checkProvider" | "updateProvider"
  >;
  readonly runner: CommandRunner;
  readonly isEnabled: () => boolean;
  readonly isBusy: () => Effect.Effect<boolean>;
}

/** A prerelease install follows its own channel, and the update command would move it to the stable one. */
const pendingVersion = (status: ProviderUpdateStatus): string | undefined =>
  status.status === "available" && status.canSelfUpdate && !status.currentVersion?.includes("-")
    ? status.latestVersion
    : undefined;

/** Updates enabled provider CLIs that have a newer version, one at a time. */
export const makeProviderAutoUpdate = (deps: ProviderAutoUpdateDeps): Effect.Effect<void> => {
  const { providers, updater, runner, isEnabled, isBusy } = deps;
  const failures = new Map<string, FailedUpdate>();

  const isBlocked = Effect.fn("ProviderAutoUpdate.isBlocked")(function* () {
    return !isEnabled() || isAnyCliUpdating() || (yield* isBusy());
  });

  const npmReplaces = async (path: string): Promise<boolean> => {
    const root = await runner(["npm", "root", "-g"], { timeoutMs: 15_000 });

    return root.ok && isInNpmRoot(path, root.stdout);
  };

  const install = Effect.fn("ProviderAutoUpdate.install")(function* (
    { id, name }: ProviderSnapshot,
    version: string,
  ) {
    const result = yield* updater.updateProvider(id);
    const { providerStatus, previousVersion, newVersion } = result;
    const stillPending = providerStatus !== undefined && pendingVersion(providerStatus) === version;
    if (stillPending || newVersion === previousVersion) {
      return yield* Effect.fail({
        message: `The update command finished, but ${name} is at v${newVersion}.`,
      });
    }
    yield* Effect.logInfo(`Updated ${name} from v${previousVersion} to v${newVersion}.`);
  });

  const updateOne = Effect.fn("ProviderAutoUpdate.updateOne")(function* (listed: ProviderSnapshot) {
    const snapshot = yield* providers.refreshOne(listed.id);
    const status = yield* updater.checkProvider(listed.id);
    const version = pendingVersion(status);
    if (version === undefined) return;

    const key = `${snapshot.kind}:${snapshot.resolvedPath}`;
    const now = yield* Clock.currentTimeMillis;
    const failed = failures.get(key);
    const failedBefore = failed?.version === version;
    if (failedBefore && now < failed.retryAt) return;

    const { resolvedPath } = snapshot;
    const addsSecondCopy =
      status.updateMethod === "npm" &&
      resolvedPath !== undefined &&
      !(yield* Effect.promise(() => npmReplaces(resolvedPath)));
    if (isCliRunningTurns(snapshot.kind) || (yield* isBlocked())) return;

    const update = addsSecondCopy
      ? Effect.fail({
          message: `${resolvedPath} belongs to another npm than the one Scuttle runs.`,
        })
      : install(snapshot, version);
    yield* update.pipe(
      Effect.tap(() => Effect.sync(() => failures.delete(key))),
      Effect.catch((error) => {
        failures.set(key, { version, retryAt: now + RETRY_AFTER_MS });
        if (failedBefore) return Effect.void;

        return Effect.logWarning(
          `Automatic ${snapshot.name} update to v${version} failed: ${error.message}`,
        );
      }),
    );
  });

  return Effect.gen(function* () {
    if (yield* isBlocked()) return;
    const statuses = yield* updater.checkAll(false, new Date().toISOString());
    const pending = new Set(
      statuses.filter((status) => pendingVersion(status) !== undefined).map((s) => s.providerId),
    );
    for (const snapshot of yield* providers.listSnapshots()) {
      if (!snapshot.enabled || !pending.has(snapshot.id)) continue;
      if (yield* isBlocked()) return;
      yield* updateOne(snapshot).pipe(Effect.ignore);
    }
  });
};
