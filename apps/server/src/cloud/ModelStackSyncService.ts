import { GlobalModelStackSyncSnapshot, type LinkedEnvironment } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { EnvironmentTransport } from "../services/environment/remote/EnvironmentTransport.ts";
import { ModelTierService } from "../services/ModelTierService.ts";
import { type CloudFetch } from "./cloudClient.ts";

const RECONCILE_INTERVAL = "60 seconds";

export interface ModelStackSyncFailure {
  readonly id: string;
  readonly name: string;
  readonly error: string;
}

export interface ModelStackSyncReport {
  readonly synced: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<ModelStackSyncFailure>;
}

export interface ModelStackSyncServiceOptions {
  readonly fetch?: CloudFetch | undefined;
  readonly credsPath?: string | null | undefined;
  readonly autoSync?: boolean | undefined;
}

export class ModelStackSyncService extends Context.Service<
  ModelStackSyncService,
  {
    readonly pushGlobal: () => Effect.Effect<ModelStackSyncReport>;
    readonly reconcile: () => Effect.Effect<ModelStackSyncReport>;
  }
>()("scuttle/server/ModelStackSyncService") {}

export const layer = (options: ModelStackSyncServiceOptions = {}) =>
  Layer.effect(
    ModelStackSyncService,
    Effect.gen(function* () {
      const transport = yield* EnvironmentTransport;
      const modelTiers = yield* ModelTierService;

      const listPeers = Effect.fn("ModelStackSyncService.listPeers")(function* () {
        const { environments } = yield* transport.listFleet();

        return environments
          .filter(
            ({ environment, isSelf }) =>
              !isSelf && (environment.status === "online" || environment.relayConnected),
          )
          .map(({ environment }) => environment);
      });

      const pushSnapshotToPeer = Effect.fn("ModelStackSyncService.pushSnapshotToPeer")(function* (
        peer: LinkedEnvironment,
        snapshot: GlobalModelStackSyncSnapshot,
      ) {
        const put = (path: string, body: unknown) =>
          transport.request(peer.id, {
            method: "PUT",
            path,
            body,
            allowLegacyRelay: true,
            sshUse: "background",
          });

        yield* put("/api/model-tiers/sync", snapshot).pipe(
          Effect.catch((error) => {
            if (error.status !== 404) return Effect.fail(error);

            return put("/api/model-tiers/enabled", { enabled: snapshot.enabled }).pipe(
              Effect.andThen(
                put("/api/model-tiers", { scope: { kind: "global" }, config: snapshot.global }),
              ),
            );
          }),
        );
      });

      const fetchPeerSnapshot = (peer: LinkedEnvironment) =>
        transport
          .call(
            peer.id,
            {
              method: "GET",
              path: "/api/model-tiers/sync",
              allowLegacyRelay: true,
              sshUse: "background",
            },
            GlobalModelStackSyncSnapshot,
          )
          .pipe(Effect.orElseSucceed(() => null));

      const pushToList = Effect.fn("ModelStackSyncService.pushToList")(function* (
        peers: ReadonlyArray<LinkedEnvironment>,
        snapshot: GlobalModelStackSyncSnapshot,
      ) {
        const results = yield* Effect.all(
          peers.map((peer) =>
            pushSnapshotToPeer(peer, snapshot).pipe(
              Effect.match({
                onSuccess: () => ({ peer, error: null }),
                onFailure: (error) => ({
                  peer,
                  error: error.status ? `HTTP ${error.status}` : error.detail,
                }),
              }),
            ),
          ),
          { concurrency: 4 },
        );

        const synced: string[] = [];
        const failed: ModelStackSyncFailure[] = [];
        for (const { peer, error } of results) {
          if (error === null) synced.push(peer.name);
          else failed.push({ id: peer.id, name: peer.name, error });
        }
        return { synced, failed } satisfies ModelStackSyncReport;
      });

      const pushGlobal = Effect.fn("ModelStackSyncService.pushGlobal")(function* () {
        const snapshot = yield* modelTiers.getGlobalSyncSnapshot();
        if (snapshot.updatedAt === null) return { synced: [], failed: [] };

        const peers = yield* listPeers();
        if (peers.length === 0) return { synced: [], failed: [] };

        return yield* pushToList(peers, snapshot);
      });

      const reconcile = Effect.fn("ModelStackSyncService.reconcile")(function* () {
        const peers = yield* listPeers();
        if (peers.length === 0) return { synced: [], failed: [] };

        const local = yield* modelTiers.getGlobalSyncSnapshot();
        const remoteEntries = yield* Effect.all(
          peers.map((peer) =>
            fetchPeerSnapshot(peer).pipe(Effect.map((snapshot) => ({ peer, snapshot }))),
          ),
          { concurrency: 4 },
        );

        let winning = local;
        for (const { snapshot } of remoteEntries) {
          if (
            snapshot?.updatedAt !== null &&
            snapshot?.updatedAt !== undefined &&
            (winning.updatedAt === null || snapshot.updatedAt > winning.updatedAt)
          ) {
            winning = snapshot;
          }
        }

        if (winning.updatedAt === null) return { synced: [], failed: [] };

        if (local.updatedAt === null || winning.updatedAt > local.updatedAt) {
          yield* modelTiers.applySyncedGlobal(winning).pipe(Effect.ignore);
        }

        const behind = remoteEntries
          .filter(
            ({ snapshot }) =>
              snapshot !== null &&
              (snapshot.updatedAt === null || snapshot.updatedAt < winning.updatedAt!),
          )
          .map(({ peer }) => peer);

        if (behind.length === 0) return { synced: [], failed: [] };
        return yield* pushToList(behind, winning);
      });

      if (options.autoSync ?? true) {
        yield* reconcile().pipe(
          Effect.ignore,
          Effect.repeat(Schedule.spaced(RECONCILE_INTERVAL)),
          Effect.delay("5 seconds"),
          Effect.forkScoped,
        );
      }

      return ModelStackSyncService.of({ pushGlobal, reconcile });
    }),
  );
