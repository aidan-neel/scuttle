import type {
  EnvironmentUpdateReport,
  FleetRemoteUpdates,
  FleetUpdateOverview,
  LinkedEnvironment,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import { CloudSyncService } from "../cloud/CloudSyncService.ts";
import type { CloudError } from "../cloud/cloudErrors.ts";
import { MachineHeartbeat } from "../cloud/MachineHeartbeat.ts";
import { compareSemver } from "./updateHelpers.ts";
import { SCUTTLE_ITEM_ID } from "./updateReport.ts";
import { UpdateService } from "./UpdateService.ts";

const REQUEST_CONCURRENCY = 4;

export class FleetUpdateService extends Context.Service<
  FleetUpdateService,
  {
    readonly overview: () => Effect.Effect<FleetUpdateOverview>;
    readonly updateEverywhere: () => Effect.Effect<FleetUpdateOverview>;
    readonly updateEnvironment: (environmentId: string) => Effect.Effect<FleetUpdateOverview>;
  }
>()("scuttle/server/FleetUpdateService") {}

const remoteFromError = (error: CloudError): FleetRemoteUpdates =>
  error._tag === "CloudSignedOutError"
    ? { kind: "signed-out" }
    : { kind: "unavailable", message: `Couldn't list linked machines: ${error.message}` };

/**
 * A linked machine gets a request when its Scuttle build is behind the newest one known here,
 * reports a pending Scuttle update, or runs a build too old to report updates at all.
 */
export const needsUpdateRequest = (environment: LinkedEnvironment, newestVersion: string) => {
  if (environment.pendingUpdate !== undefined) return false;
  const { updates } = environment;
  if (updates === undefined) return true;
  if (updates.run?.phase === "running") return false;
  if (
    updates.items.some(
      (item) => item.kind === "scuttle" && (item.state === "available" || item.state === "failed"),
    )
  ) {
    return true;
  }

  return (compareSemver(environment.scuttleVersion, newestVersion) ?? 0) < 0;
};

const newestScuttleVersion = (local: EnvironmentUpdateReport, runningVersion: string) => {
  const latest = local.items.find((item) => item.id === SCUTTLE_ITEM_ID)?.latestVersion;
  if (latest === undefined) return runningVersion;

  return (compareSemver(runningVersion, latest) ?? 0) < 0 ? latest : runningVersion;
};

export const layer = Layer.effect(
  FleetUpdateService,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const updates = yield* UpdateService;
    const cloud = yield* CloudSyncService;
    const heartbeat = yield* MachineHeartbeat;

    const otherEnvironments = Effect.gen(function* () {
      const self = yield* heartbeat.current();
      const { environments } = yield* cloud.listEnvironments();

      return environments.filter((environment) => environment.id !== self?.id);
    });

    const overview = Effect.fn("FleetUpdateService.overview")(function* () {
      const local = yield* updates.report();
      const installApp = yield* updates.installAppPending();
      const remote = yield* otherEnvironments.pipe(
        Effect.map((environments): FleetRemoteUpdates => ({ kind: "ready", environments })),
        Effect.catch((error) => Effect.succeed(remoteFromError(error))),
      );

      return { local, installApp, remote } satisfies FleetUpdateOverview;
    });

    const requestUpdate = (environment: LinkedEnvironment) =>
      cloud
        .requestEnvironmentUpdate(environment.id)
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning(
              `Couldn't request an update on ${environment.name}: ${error.message}`,
            ),
          ),
        );

    const updateEverywhere = Effect.fn("FleetUpdateService.updateEverywhere")(function* () {
      yield* updates.applyAll();
      const newest = newestScuttleVersion(yield* updates.report(), config.version);
      const environments = yield* otherEnvironments.pipe(
        Effect.catch(() => Effect.succeed<ReadonlyArray<LinkedEnvironment>>([])),
      );
      const targets = environments.filter((environment) => needsUpdateRequest(environment, newest));
      yield* Effect.forEach(targets, requestUpdate, {
        concurrency: REQUEST_CONCURRENCY,
        discard: true,
      });

      return yield* overview();
    });

    const updateEnvironment = Effect.fn("FleetUpdateService.updateEnvironment")(function* (
      environmentId: string,
    ) {
      const self = yield* heartbeat.current();
      if (environmentId === "local" || environmentId === self?.id) {
        yield* updates.applyAll();

        return yield* overview();
      }

      yield* cloud
        .requestEnvironmentUpdate(environmentId)
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning(`Couldn't request an update on ${environmentId}: ${error.message}`),
          ),
        );

      return yield* overview();
    });

    return FleetUpdateService.of({ overview, updateEverywhere, updateEnvironment });
  }),
);
