import type {
  AcpRegistryAgentSummary,
  ProviderSnapshot,
  ProviderUpdateStatus,
} from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as ProviderService from "./ProviderService.ts";
import {
  acpProviderStatus,
  providerUpdateResult,
  staticBuiltInProviderStatus,
  updatingProviderStatus,
  versionedBuiltInProviderStatus,
} from "./providerUpdateStatus.ts";
import {
  type BuiltInProviderUpdatePlan,
  type CommandRunner,
  detectBuiltInUpdatePlan,
  fetchNpmLatestVersion,
} from "./updateHelpers.ts";

export interface ProviderUpdaterDeps<E> {
  readonly providers: ProviderService.ProviderService["Service"];
  readonly fetchFn: typeof fetch;
  readonly runner: CommandRunner;
  readonly cacheTtlMs: number;
  readonly makeError: (detail: string) => E;
}

export const makeProviderUpdater = <E>(deps: ProviderUpdaterDeps<E>) => {
  const { providers, fetchFn, runner, cacheTtlMs, makeError } = deps;
  const npmVersionCache = new Map<
    string,
    { readonly version: string | undefined; readonly fetchedAt: number }
  >();
  const inFlight = new Set<string>();

  const toError = (error: { readonly message: string }) => makeError(error.message);

  const getNpmLatest = async (pkg: string, refresh: boolean): Promise<string | undefined> => {
    const now = Date.now();
    const cached = npmVersionCache.get(pkg);
    if (!refresh && cached !== undefined && now - cached.fetchedAt < cacheTtlMs) {
      return cached.version;
    }
    const version = await fetchNpmLatestVersion(pkg, fetchFn);
    npmVersionCache.set(pkg, { version, fetchedAt: now });

    return version;
  };

  const resolveStatus = async (
    snap: ProviderSnapshot,
    acpIndex: ReadonlyMap<string, AcpRegistryAgentSummary> | null,
    refresh: boolean,
    checkedAt: string,
  ): Promise<ProviderUpdateStatus> => {
    if (snap.kind === "acp-registry") {
      const entry = snap.acpAgentId ? acpIndex?.get(snap.acpAgentId) : undefined;

      return acpProviderStatus(snap, entry, checkedAt);
    }
    const plan = detectBuiltInUpdatePlan(snap.kind, snap.resolvedPath);
    const fixed = staticBuiltInProviderStatus(snap, plan, checkedAt);
    if (fixed !== null) return fixed;

    const latestVersion = plan.npmPackage
      ? await getNpmLatest(plan.npmPackage, refresh)
      : undefined;

    return versionedBuiltInProviderStatus(snap, plan, latestVersion, checkedAt);
  };

  const checkSingle: typeof resolveStatus = async (snap, acpIndex, refresh, checkedAt) =>
    inFlight.has(snap.id)
      ? updatingProviderStatus(snap, checkedAt)
      : resolveStatus(snap, acpIndex, refresh, checkedAt);

  const loadAcpIndex = (refresh: boolean) =>
    providers.listAcpRegistry(refresh ? { refresh: true } : undefined).pipe(
      Effect.map((list) => new Map(list.map((entry) => [entry.id, entry] as const))),
      Effect.catch(() => Effect.succeed(null)),
    );

  const checkAll = Effect.fn("UpdateService.checkAllProviders")(function* (
    refresh: boolean,
    checkedAt: string,
  ) {
    const snapshots = yield* providers.listSnapshots();
    const hasAcp = snapshots.some((s) => s.kind === "acp-registry");
    const acpIndex = hasAcp ? yield* loadAcpIndex(refresh) : null;

    return yield* Effect.promise(() =>
      Promise.all(snapshots.map((s) => checkSingle(s, acpIndex, refresh, checkedAt))),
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

    const acpIndex = snap.kind === "acp-registry" ? yield* loadAcpIndex(refresh) : null;

    return yield* Effect.promise(() => checkSingle(snap, acpIndex, refresh, checkedAt));
  });

  const upgradeAcp = Effect.fn("UpdateService.upgradeAcpProvider")(function* (
    current: ProviderSnapshot,
  ) {
    const upgraded = yield* providers.upgradeAcpInstance(current.id).pipe(Effect.mapError(toError));
    const acpIndex = yield* loadAcpIndex(false);
    const providerStatus = yield* Effect.promise(() =>
      resolveStatus(upgraded, acpIndex, false, new Date().toISOString()),
    );

    return providerUpdateResult({
      provider: upgraded,
      providerStatus,
      previousVersion: current.acpVersion ?? current.version,
      newVersion: upgraded.acpVersion ?? upgraded.version,
      unchangedMessage: `${upgraded.name} is up to date.`,
    });
  });

  const updateBuiltIn = Effect.fn("UpdateService.selfUpdateBuiltInProvider")(function* (
    current: ProviderSnapshot,
    plan: BuiltInProviderUpdatePlan,
    snapshots: ReadonlyArray<ProviderSnapshot>,
  ) {
    const { command } = plan;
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
      resolveStatus(refreshed, null, true, new Date().toISOString()),
    );

    return providerUpdateResult({
      provider: refreshed,
      providerStatus,
      previousVersion: current.acpVersion ?? current.version,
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

    inFlight.add(id);
    const update =
      current.kind === "acp-registry"
        ? upgradeAcp(current)
        : updateBuiltIn(
            current,
            detectBuiltInUpdatePlan(current.kind, current.resolvedPath),
            snapshots,
          );

    return yield* update.pipe(Effect.ensuring(Effect.sync(() => inFlight.delete(id))));
  });

  return { checkAll, checkProvider, updateProvider };
};
