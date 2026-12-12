import { omitUndefined } from "@scuttle/shared/object";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  AcpRegistryAgentSummary,
  ApplyUpdateResult,
  EnvironmentUpdateReport,
  EnvironmentUpdateRequestId,
  EnvironmentUpdateRun,
  ProviderSnapshot,
  ProviderUpdateStatus,
  UpdateOverview,
} from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as EventBus from "./EventBus.ts";
import * as ProviderService from "./ProviderService.ts";
import {
  acpProviderStatus,
  staticBuiltInProviderStatus,
  updatingProviderStatus,
  versionedBuiltInProviderStatus,
} from "./providerUpdateStatus.ts";
import {
  type BuiltInProviderUpdatePlan,
  type CommandRunner,
  compareSemver,
  detectBuiltInUpdatePlan,
  fetchLatestGithubRelease,
  fetchNpmLatestVersion,
  type GithubReleaseInfo,
  inspectLocalGitCheckout,
  runCommandWithOutput,
} from "./updateHelpers.ts";
import { makeUpdateRunner } from "./updateRun.ts";
import {
  buildDesktopReleaseStatus,
  buildWebUpdateStatus,
  installWebBundleArchive,
} from "./webUpdateHelpers.ts";

const DEFAULT_UPDATE_REPO = "aidan-neel/scuttle";
const CACHE_TTL_MS = 5 * 60 * 1_000;

class UpdateServiceError extends Schema.TaggedError<UpdateServiceError>()("UpdateServiceError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const toUpdateServiceError = (error: { readonly message: string }) =>
  new UpdateServiceError({ detail: error.message });

const providerUpdateResult = (input: {
  readonly provider: ProviderSnapshot;
  readonly providerStatus: ProviderUpdateStatus;
  readonly previousVersion: string | undefined;
  readonly newVersion: string | undefined;
  readonly unchangedMessage: string;
}): ApplyUpdateResult => ({
  ok: true,
  target: "provider",
  ...omitUndefined({
    previousVersion: input.previousVersion || undefined,
    newVersion: input.newVersion || undefined,
  }),
  reloadRequired: false,
  message:
    input.newVersion && input.newVersion !== input.previousVersion
      ? `Updated ${input.provider.name} to v${input.newVersion}.`
      : input.unchangedMessage,
  provider: input.provider,
  providerStatus: input.providerStatus,
});

export interface UpdateServiceOptions {
  readonly repo?: string;
  readonly repoRoot?: string;
  readonly fetchFn?: typeof fetch;
  readonly runner?: CommandRunner;
  readonly onWebDistUpdated?: (webDistDir: string) => void;
}

export class UpdateService extends Context.Service<
  UpdateService,
  {
    readonly getOverview: (options?: {
      readonly refresh?: boolean;
      readonly clientBuildId?: string;
    }) => Effect.Effect<UpdateOverview>;
    readonly checkProvider: (
      id: ProviderId,
      options?: { readonly refresh?: boolean },
    ) => Effect.Effect<ProviderUpdateStatus, UpdateServiceError>;
    readonly updateProvider: (
      id: ProviderId,
    ) => Effect.Effect<ApplyUpdateResult, UpdateServiceError>;
    readonly applyWebUpdate: () => Effect.Effect<ApplyUpdateResult, UpdateServiceError>;
    readonly applyAll: (options?: {
      readonly requestId?: EnvironmentUpdateRequestId;
    }) => Effect.Effect<EnvironmentUpdateRun>;
    readonly report: () => Effect.Effect<EnvironmentUpdateReport>;
    readonly installAppPending: () => Effect.Effect<boolean>;
  }
>()("scuttle/server/UpdateService") {}

const make = (options: UpdateServiceOptions = {}) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const providers = yield* ProviderService.ProviderService;
    const eventBus = yield* EventBus.EventBus;

    const repo = options.repo ?? process.env.SCUTTLE_UPDATE_REPO?.trim() ?? DEFAULT_UPDATE_REPO;
    const repoRoot = options.repoRoot ?? process.cwd();
    const fetchFn = options.fetchFn ?? fetch;
    const runner = options.runner ?? runCommandWithOutput;

    let activeWebDistDir = config.webDistDir;
    let cachedRelease: {
      readonly info: GithubReleaseInfo | null;
      readonly fetchedAt: number;
    } | null = null;
    const npmVersionCache = new Map<
      string,
      { readonly version: string | undefined; readonly fetchedAt: number }
    >();
    const inFlightProviders = new Set<string>();
    let webUpdateInFlight = false;

    const getRelease = async (refresh: boolean): Promise<GithubReleaseInfo | null> => {
      if (ServerConfig.desktopBuild?.env === "dev") return null;
      const now = Date.now();
      if (!refresh && cachedRelease !== null && now - cachedRelease.fetchedAt < CACHE_TTL_MS) {
        return cachedRelease.info;
      }
      const info = await fetchLatestGithubRelease(repo, fetchFn);
      cachedRelease = { info, fetchedAt: now };
      return info;
    };

    const getNpmLatest = async (pkg: string, refresh: boolean): Promise<string | undefined> => {
      const now = Date.now();
      const cached = npmVersionCache.get(pkg);
      if (!refresh && cached !== undefined && now - cached.fetchedAt < CACHE_TTL_MS) {
        return cached.version;
      }
      const version = await fetchNpmLatestVersion(pkg, fetchFn);
      npmVersionCache.set(pkg, { version, fetchedAt: now });
      return version;
    };

    const resolveProviderStatus = async (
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

    const checkSingleProvider: typeof resolveProviderStatus = async (
      snap,
      acpIndex,
      refresh,
      checkedAt,
    ) =>
      inFlightProviders.has(snap.id)
        ? updatingProviderStatus(snap, checkedAt)
        : resolveProviderStatus(snap, acpIndex, refresh, checkedAt);

    const loadAcpIndex = (refresh: boolean) =>
      providers.listAcpRegistry(refresh ? { refresh: true } : undefined).pipe(
        Effect.map((list) => new Map(list.map((entry) => [entry.id, entry] as const))),
        Effect.catch(() => Effect.succeed(null)),
      );

    const getOverview = Effect.fn("UpdateService.getOverview")(function* (opts?: {
      readonly refresh?: boolean;
      readonly clientBuildId?: string;
    }) {
      const refresh = opts?.refresh === true;
      const checkedAt = new Date().toISOString();
      const snapshots = yield* providers.listSnapshots();
      const hasAcp = snapshots.some((s) => s.kind === "acp-registry");
      const acpIndex = hasAcp ? yield* loadAcpIndex(refresh) : null;
      const release = yield* Effect.promise(() => getRelease(refresh));
      const web = yield* Effect.promise(() =>
        buildWebUpdateStatus({
          currentVersion: config.version,
          activeWebDistDir,
          repoRoot,
          release,
          clientBuildId: opts?.clientBuildId,
          refresh,
          checkedAt,
          runner,
        }),
      );
      const desktop = buildDesktopReleaseStatus(config.version, release, checkedAt);
      const providerStatuses = yield* Effect.promise(() =>
        Promise.all(snapshots.map((s) => checkSingleProvider(s, acpIndex, refresh, checkedAt))),
      );
      return { web, desktop, providers: providerStatuses, checkedAt };
    });

    const checkProvider = Effect.fn("UpdateService.checkProvider")(function* (
      id: ProviderId,
      opts?: { readonly refresh?: boolean },
    ) {
      const refresh = opts?.refresh === true;
      const checkedAt = new Date().toISOString();
      const snapshots = yield* providers.listSnapshots();
      const snap = snapshots.find((s) => s.id === id);
      if (!snap) {
        return yield* new UpdateServiceError({ detail: `Provider "${id}" was not found.` });
      }
      const acpIndex = snap.kind === "acp-registry" ? yield* loadAcpIndex(refresh) : null;
      return yield* Effect.promise(() => checkSingleProvider(snap, acpIndex, refresh, checkedAt));
    });

    const upgradeAcpProvider = Effect.fn("UpdateService.upgradeAcpProvider")(function* (
      current: ProviderSnapshot,
    ) {
      const upgraded = yield* providers
        .upgradeAcpInstance(current.id)
        .pipe(Effect.mapError(toUpdateServiceError));
      const acpIndex = yield* loadAcpIndex(false);
      const providerStatus = yield* Effect.promise(() =>
        resolveProviderStatus(upgraded, acpIndex, false, new Date().toISOString()),
      );

      return providerUpdateResult({
        provider: upgraded,
        providerStatus,
        previousVersion: current.acpVersion ?? current.version,
        newVersion: upgraded.acpVersion ?? upgraded.version,
        unchangedMessage: `${upgraded.name} is up to date.`,
      });
    });

    const selfUpdateBuiltInProvider = Effect.fn("UpdateService.selfUpdateBuiltInProvider")(
      function* (
        current: ProviderSnapshot,
        plan: BuiltInProviderUpdatePlan,
        snapshots: ReadonlyArray<ProviderSnapshot>,
      ) {
        const { command } = plan;
        if (!plan.canSelfUpdate || !command) {
          return yield* new UpdateServiceError({
            detail: `${current.name} cannot self-update automatically (${plan.displayCommand}).`,
          });
        }

        const result = yield* Effect.promise(() => runner(command, { timeoutMs: 180_000 }));
        if (!result.ok) {
          const output = result.stderr || result.stdout || `exit code ${result.exitCode}`;
          return yield* new UpdateServiceError({
            detail: `Failed to update ${current.name}: ${output.slice(-400)}`,
          });
        }

        const refreshed = yield* providers
          .refreshOne(current.id)
          .pipe(Effect.mapError(toUpdateServiceError));
        for (const sibling of snapshots) {
          if (sibling.kind !== current.kind || sibling.id === current.id) continue;
          yield* providers.refreshOne(sibling.id).pipe(Effect.catch(() => Effect.void));
        }
        const providerStatus = yield* Effect.promise(() =>
          resolveProviderStatus(refreshed, null, true, new Date().toISOString()),
        );

        return providerUpdateResult({
          provider: refreshed,
          providerStatus,
          previousVersion: current.acpVersion ?? current.version,
          newVersion: refreshed.version,
          unchangedMessage: `${refreshed.name} update completed.`,
        });
      },
    );

    const updateProvider = Effect.fn("UpdateService.updateProvider")(function* (id: ProviderId) {
      if (inFlightProviders.has(id)) {
        return yield* new UpdateServiceError({ detail: `Provider "${id}" is already updating.` });
      }
      const snapshots = yield* providers.listSnapshots();
      const current = snapshots.find((s) => s.id === id);
      if (!current) {
        return yield* new UpdateServiceError({ detail: `Provider "${id}" was not found.` });
      }

      inFlightProviders.add(id);
      const update =
        current.kind === "acp-registry"
          ? upgradeAcpProvider(current)
          : selfUpdateBuiltInProvider(
              current,
              detectBuiltInUpdatePlan(current.kind, current.resolvedPath),
              snapshots,
            );
      return yield* update.pipe(Effect.ensuring(Effect.sync(() => inFlightProviders.delete(id))));
    });

    const publishWebStatus = Effect.fn("UpdateService.publishWebStatus")(function* () {
      const overview = yield* getOverview({ refresh: false });
      yield* eventBus.publish({ kind: "update.status", overview });
      return overview.web;
    });

    const installReleaseBundle = Effect.fn("UpdateService.installReleaseBundle")(function* (
      release: GithubReleaseInfo,
      assetUrl: string,
    ) {
      const installedDir = yield* Effect.tryPromise({
        try: () =>
          installWebBundleArchive({
            assetUrl,
            version: release.version,
            dataDir: config.dataDir,
            fetchFn,
            runner,
          }),
        catch: (err) =>
          new UpdateServiceError({ detail: err instanceof Error ? err.message : String(err) }),
      });
      activeWebDistDir = installedDir;
      options.onWebDistUpdated?.(installedDir);

      const status = yield* publishWebStatus();
      return {
        ok: true,
        target: "web" as const,
        previousVersion: config.version,
        newVersion: release.version,
        reloadRequired: true,
        message: `Scuttle updated to v${release.version}. Reload to use it.`,
        status,
      };
    });

    const pullAndRebuildWeb = Effect.fn("UpdateService.pullAndRebuildWeb")(function* () {
      const pull = yield* Effect.promise(() =>
        runner(["git", "pull", "--ff-only"], { cwd: repoRoot, timeoutMs: 60_000 }),
      );
      if (!pull.ok) {
        return yield* new UpdateServiceError({
          detail: `git pull failed: ${pull.stderr || pull.stdout}`,
        });
      }

      const build = yield* Effect.promise(() =>
        runner(["bun", "--filter", "@scuttle/web", "build"], { cwd: repoRoot, timeoutMs: 180_000 }),
      );
      if (!build.ok) {
        return yield* new UpdateServiceError({
          detail: `Web rebuild failed: ${build.stderr || build.stdout}`,
        });
      }

      const builtDir = NodePath.join(repoRoot, "apps/web/dist");
      if (NodeFS.existsSync(NodePath.join(builtDir, "index.html"))) {
        activeWebDistDir = builtDir;
        options.onWebDistUpdated?.(builtDir);
      }

      const status = yield* publishWebStatus();
      return {
        ok: true,
        target: "web" as const,
        previousVersion: config.version,
        newVersion: config.version,
        reloadRequired: true,
        message: "Pulled the latest changes and rebuilt Scuttle. Reload to update.",
        status,
      };
    });

    const runWebUpdate = Effect.fn("UpdateService.runWebUpdate")(function* () {
      const checkedAt = new Date().toISOString();
      const release = yield* Effect.promise(() => getRelease(true));
      const assetUrl = release?.webAssetUrl;
      if (
        release !== null &&
        assetUrl !== undefined &&
        (compareSemver(config.version, release.version) ?? 0) < 0
      ) {
        return yield* installReleaseBundle(release, assetUrl);
      }

      const git = yield* Effect.promise(() => inspectLocalGitCheckout(repoRoot, runner, true));
      if (git.isGitRepo && git.behindCount > 0) {
        if (!git.clean) {
          return yield* new UpdateServiceError({
            detail:
              "Can't update Scuttle while the git working tree has local changes. Commit or stash them first.",
          });
        }
        return yield* pullAndRebuildWeb();
      }

      const status = yield* Effect.promise(() =>
        buildWebUpdateStatus({
          currentVersion: config.version,
          activeWebDistDir,
          repoRoot,
          release,
          clientBuildId: undefined,
          refresh: false,
          checkedAt,
          runner,
        }),
      );
      return {
        ok: true,
        target: "web" as const,
        previousVersion: config.version,
        newVersion: config.version,
        reloadRequired: false,
        message: status.message ?? "Scuttle is already up to date.",
        status,
      };
    });

    const applyWebUpdate = Effect.fn("UpdateService.applyWebUpdate")(function* () {
      if (webUpdateInFlight) {
        return yield* new UpdateServiceError({
          detail: "A Scuttle update is already in progress.",
        });
      }
      webUpdateInFlight = true;
      return yield* runWebUpdate().pipe(
        Effect.ensuring(
          Effect.sync(() => {
            webUpdateInFlight = false;
          }),
        ),
      );
    });

    const updateRun = makeUpdateRunner({
      isDesktop: config.cloud.isDesktop,
      scope: yield* Effect.scope,
      getOverview,
      updateProvider,
      applyWebUpdate,
    });

    return UpdateService.of({
      getOverview,
      checkProvider,
      updateProvider,
      applyWebUpdate,
      applyAll: updateRun.applyAll,
      report: updateRun.report,
      installAppPending: updateRun.installAppPending,
    });
  });

export const makeLayer = (options?: UpdateServiceOptions) =>
  Layer.effect(UpdateService, make(options));
export const layer = makeLayer();
