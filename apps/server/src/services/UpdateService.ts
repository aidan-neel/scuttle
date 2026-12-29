import type {
  ApplyUpdateResult,
  EnvironmentUpdateReport,
  EnvironmentUpdateRequestId,
  EnvironmentUpdateRun,
  ProviderAutoUpdate,
  ProviderUpdateStatus,
  UpdateOverview,
  UpdateSettings,
} from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { isAnyCliUpdating } from "../providers/cliUpdateGate.ts";
import { makeCliAutoUpdate, startAutoUpdateLoop } from "./autoUpdateLoop.ts";
import {
  type CliReleaseAssets,
  findCliReleaseAssets,
  installCliBinary,
  isAutoUpdateEnabled,
  isDevVersion,
} from "./cliBinaryUpdate.ts";
import * as EventBus from "./EventBus.ts";
import { makeProviderAutoUpdate } from "./providerAutoUpdate.ts";
import * as ProviderService from "./ProviderService.ts";
import { makeProviderUpdater } from "./providerUpdater.ts";
import {
  type CommandRunner,
  compareSemver,
  fetchLatestGithubRelease,
  type GithubReleaseInfo,
  inspectLocalGitCheckout,
  runCommandWithOutput,
} from "./updateHelpers.ts";
import { makeUpdateRunner } from "./updateRun.ts";
import { readUpdateSettings, writeUpdateSettings } from "./updateSettings.ts";
import {
  buildDesktopReleaseStatus,
  buildWebUpdateStatus,
  installWebBundleArchive,
  pullAndRebuildGitWeb,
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

export interface AutoInstallStatus {
  readonly installRequested: boolean;
  readonly busy: boolean;
  readonly autoUpdate: boolean;
}

export interface UpdateServiceOptions {
  readonly repo?: string;
  readonly repoRoot?: string;
  readonly fetchFn?: typeof fetch;
  readonly runner?: CommandRunner;
  readonly onWebDistUpdated?: (webDistDir: string) => void;
  readonly cliBinaryPath?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly onBinaryUpdated?: (version: string) => void;
  readonly isBusy?: () => Effect.Effect<boolean>;
  readonly autoUpdate?: boolean;
  readonly autoUpdateInitialDelayMs?: number;
  readonly autoUpdateIntervalMs?: number;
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
    readonly autoInstallStatus: () => Effect.Effect<AutoInstallStatus>;
    readonly updateSettings: (settings: UpdateSettings) => Effect.Effect<UpdateSettings>;
  }
>()("scuttle/server/UpdateService") {}

const make = (options: UpdateServiceOptions = {}) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const providers = yield* ProviderService.ProviderService;
    const eventBus = yield* EventBus.EventBus;
    const { db } = yield* Sqlite.SqliteDatabase;

    const repo = options.repo ?? process.env.SCUTTLE_UPDATE_REPO?.trim() ?? DEFAULT_UPDATE_REPO;
    const repoRoot = options.repoRoot ?? process.cwd();
    const fetchFn = options.fetchFn ?? fetch;
    const runner = options.runner ?? runCommandWithOutput;
    const cliBinaryPath = options.cliBinaryPath;
    const platform = options.platform ?? process.platform;
    const arch = options.arch ?? process.arch;
    const isBusy = options.isBusy ?? (() => Effect.succeed(false));
    const autoUpdateAllowed =
      options.autoUpdate === true &&
      isAutoUpdateEnabled() &&
      ServerConfig.desktopBuild?.env !== "dev" &&
      !isDevVersion(config.version);
    const providerAutoUpdate = (): ProviderAutoUpdate => {
      if (!autoUpdateAllowed) return "blocked";
      return readUpdateSettings(db).autoUpdateProviders ? "on" : "off";
    };

    let activeWebDistDir = config.webDistDir;
    let installedBinaryVersion: string | undefined;
    let cachedRelease: {
      readonly info: GithubReleaseInfo | null;
      readonly fetchedAt: number;
    } | null = null;
    let webUpdateInFlight = false;

    const providerUpdater = makeProviderUpdater({
      providers,
      fetchFn,
      runner,
      cacheTtlMs: CACHE_TTL_MS,
      makeError: (detail) => new UpdateServiceError({ detail }),
    });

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

    const getOverview = Effect.fn("UpdateService.getOverview")(function* (opts?: {
      readonly refresh?: boolean;
      readonly clientBuildId?: string;
    }) {
      const refresh = opts?.refresh === true;
      const checkedAt = new Date().toISOString();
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
          ...(cliBinaryPath !== undefined ? { cliBinaryPath } : {}),
          platform,
          arch,
          ...(installedBinaryVersion !== undefined ? { installedBinaryVersion } : {}),
        }),
      );
      const desktop = buildDesktopReleaseStatus(config.version, release, checkedAt);
      const providerStatuses = yield* providerUpdater.checkAll(refresh, checkedAt);

      return {
        web,
        desktop,
        providers: providerStatuses,
        providerAutoUpdate: providerAutoUpdate(),
        checkedAt,
      };
    });

    const { checkProvider, updateProvider } = providerUpdater;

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

    const installCliRelease = Effect.fn("UpdateService.installCliRelease")(function* (
      release: GithubReleaseInfo,
      binaryPath: string,
      assets: CliReleaseAssets,
    ) {
      yield* Effect.tryPromise({
        try: () =>
          installCliBinary({
            binaryPath,
            assetName: assets.assetName,
            assetUrl: assets.assetUrl,
            sha256SumsUrl: assets.sha256SumsUrl,
            version: release.version,
            fetchFn,
            platform,
          }),
        catch: (err) =>
          new UpdateServiceError({ detail: err instanceof Error ? err.message : String(err) }),
      });
      installedBinaryVersion = release.version;

      const status = yield* publishWebStatus();
      options.onBinaryUpdated?.(release.version);

      return {
        ok: true,
        target: "web" as const,
        previousVersion: config.version,
        newVersion: release.version,
        reloadRequired: true,
        message: `Updated Scuttle to v${release.version}. Restarting to finish.`,
        status,
      };
    });

    const pullAndRebuildWeb = Effect.fn("UpdateService.pullAndRebuildWeb")(function* () {
      const builtDir = yield* Effect.tryPromise({
        try: () => pullAndRebuildGitWeb(repoRoot, runner),
        catch: (err) =>
          new UpdateServiceError({ detail: err instanceof Error ? err.message : String(err) }),
      });
      if (builtDir !== undefined) {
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
      if (release !== null && (compareSemver(config.version, release.version) ?? 0) < 0) {
        if (cliBinaryPath !== undefined) {
          const cliAssets = findCliReleaseAssets(release, platform, arch);
          if (cliAssets !== null) {
            return yield* installCliRelease(release, cliBinaryPath, cliAssets);
          }
        }
        if (release.webAssetUrl !== undefined) {
          return yield* installReleaseBundle(release, release.webAssetUrl);
        }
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
          ...(cliBinaryPath !== undefined ? { cliBinaryPath } : {}),
          platform,
          arch,
          ...(installedBinaryVersion !== undefined ? { installedBinaryVersion } : {}),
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

    const scope = yield* Effect.scope;
    const updateRun = makeUpdateRunner({
      isDesktop: config.cloud.isDesktop,
      scope,
      getOverview,
      applyWebUpdate,
    });

    if (autoUpdateAllowed) {
      const updatesOwnBinary = !config.cloud.isDesktop && cliBinaryPath !== undefined;
      const cliAutoUpdate = makeCliAutoUpdate({
        currentVersion: config.version,
        platform,
        arch,
        isBusy,
        getLatestRelease: () => getRelease(true),
        applyBinaryUpdate: applyWebUpdate,
      });
      const providerUpdates = makeProviderAutoUpdate({
        providers,
        updater: providerUpdater,
        runner,
        isEnabled: () => providerAutoUpdate() === "on",
        isBusy,
      });
      yield* startAutoUpdateLoop({
        scope,
        ...(options.autoUpdateInitialDelayMs !== undefined
          ? { initialDelayMs: options.autoUpdateInitialDelayMs }
          : {}),
        ...(options.autoUpdateIntervalMs !== undefined
          ? { intervalMs: options.autoUpdateIntervalMs }
          : {}),
        isBusy,
        isInstalled: () => installedBinaryVersion !== undefined,
        steps: updatesOwnBinary ? [cliAutoUpdate, providerUpdates] : [providerUpdates],
      });
    }

    const autoInstallStatus = Effect.fn("UpdateService.autoInstallStatus")(function* () {
      const installRequested = yield* updateRun.installAppPending();
      const busy = isAnyCliUpdating() || (yield* isBusy());

      return { installRequested, busy, autoUpdate: autoUpdateAllowed };
    });

    const updateSettings = Effect.fn("UpdateService.updateSettings")((settings: UpdateSettings) =>
      Effect.sync(() => writeUpdateSettings(db, settings)),
    );

    return UpdateService.of({
      getOverview,
      checkProvider,
      updateProvider,
      applyWebUpdate,
      applyAll: updateRun.applyAll,
      report: updateRun.report,
      installAppPending: updateRun.installAppPending,
      autoInstallStatus,
      updateSettings,
    });
  });

export const makeLayer = (options?: UpdateServiceOptions) =>
  Layer.effect(UpdateService, make(options));
export const layer = makeLayer();
