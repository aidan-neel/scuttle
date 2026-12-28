import type { ProviderSnapshot, ProviderUpdateStatus } from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { holdCliForUpdate } from "../providers/cliUpdateGate.ts";
import { unwritableInstallDir } from "./providerInstall.ts";
import type * as ProviderService from "./ProviderService.ts";
import {
  managedElsewhereMessage,
  providerUpdateResult,
  staticBuiltInProviderStatus,
  updatingProviderStatus,
  versionedBuiltInProviderStatus,
} from "./providerUpdateStatus.ts";
import {
  type BuiltInProviderUpdatePlan,
  type CommandRunner,
  detectBuiltInUpdatePlan,
  fetchProviderVersion,
} from "./updateHelpers.ts";

export interface ProviderUpdaterDeps<E> {
  readonly providers: Pick<
    ProviderService.ProviderService["Service"],
    "listSnapshots" | "refreshOne"
  >;
  readonly fetchFn: typeof fetch;
  readonly runner: CommandRunner;
  readonly cacheTtlMs: number;
  readonly makeError: (detail: string) => E;
}

const resolveUpdatePlan = ({ kind, resolvedPath }: ProviderSnapshot): BuiltInProviderUpdatePlan => {
  const plan = detectBuiltInUpdatePlan(kind, resolvedPath);
  const unwritableDir = plan.canSelfUpdate ? unwritableInstallDir(resolvedPath) : undefined;
  if (unwritableDir === undefined) return plan;

  return {
    method: "manual",
    canSelfUpdate: false,
    displayCommand: plan.displayCommand,
    unwritableDir,
  };
};

export const makeProviderUpdater = <E>(deps: ProviderUpdaterDeps<E>) => {
  const { providers, fetchFn, runner, cacheTtlMs, makeError } = deps;
  const versionCache = new Map<
    string,
    { readonly version: string | undefined; readonly fetchedAt: number }
  >();
  const inFlight = new Set<string>();

  const toError = (error: { readonly message: string }) => makeError(error.message);

  const getLatestVersion = async (url: string, refresh: boolean): Promise<string | undefined> => {
    const now = Date.now();
    const cached = versionCache.get(url);
    if (!refresh && cached !== undefined && now - cached.fetchedAt < cacheTtlMs) {
      return cached.version;
    }
    const version = await fetchProviderVersion(url, fetchFn);
    versionCache.set(url, { version, fetchedAt: now });

    return version;
  };

  const resolveStatus = async (
    snap: ProviderSnapshot,
    refresh: boolean,
    checkedAt: string,
  ): Promise<ProviderUpdateStatus> => {
    const plan = resolveUpdatePlan(snap);
    const fixed = staticBuiltInProviderStatus(snap, plan, checkedAt);
    if (fixed !== null) return fixed;

    const versionUrl = plan.npmPackage
      ? `https://registry.npmjs.org/${plan.npmPackage}/latest`
      : plan.versionUrl;
    const latestVersion = versionUrl ? await getLatestVersion(versionUrl, refresh) : undefined;

    return versionedBuiltInProviderStatus(snap, plan, latestVersion, checkedAt);
  };

  const checkSingle: typeof resolveStatus = async (snap, refresh, checkedAt) =>
    inFlight.has(snap.id)
      ? updatingProviderStatus(snap, checkedAt)
      : resolveStatus(snap, refresh, checkedAt);

  const checkAll = Effect.fn("UpdateService.checkAllProviders")(function* (
    refresh: boolean,
    checkedAt: string,
  ) {
    const snapshots = yield* providers.listSnapshots();

    return yield* Effect.promise(() =>
      Promise.all(snapshots.map((s) => checkSingle(s, refresh, checkedAt))),
    );
  });

  const checkProvider = Effect.fn("UpdateService.checkProvider")(function* (
    id: ProviderId,
    opts?: { readonly refresh?: boolean },
  ) {
    const refresh = opts?.refresh === true;
    const checkedAt = new Date().toISOString();
    const snapshots = yield* providers.listSnapshots();
    const snap = snapshots.find((s) => s.id === id);
    if (!snap) return yield* Effect.fail(makeError(`Provider "${id}" was not found.`));

    return yield* Effect.promise(() => checkSingle(snap, refresh, checkedAt));
  });

  const updateBuiltIn = Effect.fn("UpdateService.selfUpdateBuiltInProvider")(function* (
    current: ProviderSnapshot,
    plan: BuiltInProviderUpdatePlan,
    snapshots: ReadonlyArray<ProviderSnapshot>,
  ) {
    const { command, unwritableDir } = plan;
    if (unwritableDir !== undefined) {
      return yield* Effect.fail(makeError(managedElsewhereMessage(unwritableDir)));
    }
    if (!plan.canSelfUpdate || !command) {
      return yield* Effect.fail(
        makeError(`${current.name} cannot self-update automatically (${plan.displayCommand}).`),
      );
    }

    const result = yield* Effect.promise(() => runner(command, { timeoutMs: 180_000 }));
    if (!result.ok) {
      const output = result.stderr || result.stdout || `exit code ${result.exitCode}`;

      return yield* Effect.fail(
        makeError(`Failed to update ${current.name}: ${output.slice(-400)}`),
      );
    }

    const refreshed = yield* providers.refreshOne(current.id).pipe(Effect.mapError(toError));
    for (const sibling of snapshots) {
      if (sibling.kind !== current.kind || sibling.id === current.id) continue;
      yield* providers.refreshOne(sibling.id).pipe(Effect.catch(() => Effect.void));
    }

    const providerStatus = yield* Effect.promise(() =>
      resolveStatus(refreshed, true, new Date().toISOString()),
    );

    return providerUpdateResult({
      provider: refreshed,
      providerStatus,
      previousVersion: current.version,
      newVersion: refreshed.version,
      unchangedMessage: `${refreshed.name} update completed.`,
    });
  });

  const updateProvider = Effect.fn("UpdateService.updateProvider")(function* (id: ProviderId) {
    if (inFlight.has(id)) {
      return yield* Effect.fail(makeError(`Provider "${id}" is already updating.`));
    }
    const snapshots = yield* providers.listSnapshots();
    const current = snapshots.find((s) => s.id === id);
    if (!current) return yield* Effect.fail(makeError(`Provider "${id}" was not found.`));

    const release = holdCliForUpdate(current.kind);
    if (release === null) {
      return yield* Effect.fail(makeError(`Another ${current.kind} update is already running.`));
    }
    inFlight.add(id);

    return yield* updateBuiltIn(current, resolveUpdatePlan(current), snapshots).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          inFlight.delete(id);
          release();
        }),
      ),
    );
  });

  return { checkAll, checkProvider, updateProvider };
};
