import * as NodePath from "node:path";
import { GlobalModelStackSyncSnapshot, type LinkedEnvironment } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import { ModelTierService } from "../services/ModelTierService.ts";
import { type CloudFetch } from "./cloudClient.ts";
import { makeCloudSession } from "./cloudSession.ts";
import { CloudStateStore, recordedPairing } from "./cloudStateStore.ts";
import { CloudSyncService } from "./CloudSyncService.ts";
import { readMachineCreds } from "./machineCreds.ts";

const RECONCILE_INTERVAL = "60 seconds";
const PEER_TIMEOUT_MS = 8_000;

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

const isReachablePeer = (env: LinkedEnvironment, selfId: string | null): boolean =>
  env.id !== selfId && (env.status === "online" || env.relayConnected === true);

const proxyBase = (baseUrl: string, envId: string): string =>
  `${baseUrl.replace(/\/+$/, "")}/v1/environments/${encodeURIComponent(envId)}/proxy`;

const decodeSyncSnapshot = Schema.decodeUnknownOption(GlobalModelStackSyncSnapshot);

export const layer = (options: ModelStackSyncServiceOptions = {}) =>
  Layer.effect(
    ModelStackSyncService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const store = yield* CloudStateStore;
      const cloudSync = yield* CloudSyncService;
      const modelTiers = yield* ModelTierService;
      const fetchFn: CloudFetch = options.fetch ?? ((input, init) => fetch(input, init));
      const sessionApi = makeCloudSession(store, () => config.cloud.url);

      const selfEnvironmentId = (): string | null => {
        const credsFile = options.credsPath ?? NodePath.join(config.dataDir, "cloud.json");
        return (
          readMachineCreds(credsFile)?.environmentId ??
          recordedPairing(config.dataDir)?.environmentId ??
          null
        );
      };

      const listPeers = Effect.fn("ModelStackSyncService.listPeers")(function* () {
        const session = sessionApi.activeSession();
        if (session === null) return null;
        const result = yield* cloudSync.listEnvironments().pipe(Effect.option);
        if (result._tag === "None") return null;
        const selfId = selfEnvironmentId();
        return {
          session,
          peers: result.value.environments.filter((env) => isReachablePeer(env, selfId)),
        };
      });

      const pushSnapshotToPeer = (
        baseUrl: string,
        token: string,
        peer: LinkedEnvironment,
        snapshot: GlobalModelStackSyncSnapshot,
      ): Effect.Effect<string | null> =>
        Effect.tryPromise({
          try: async () => {
            const headers = {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            };
            const url = `${proxyBase(baseUrl, peer.id)}/api/model-tiers/sync`;
            const res = await fetchFn(url, {
              method: "PUT",
              headers,
              body: JSON.stringify(snapshot),
              signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
            });
            if (res.ok) return null;
            if (res.status !== 404) return `HTTP ${res.status}`;

            const legacyBase = proxyBase(baseUrl, peer.id);
            const enabledRes = await fetchFn(`${legacyBase}/api/model-tiers/enabled`, {
              method: "PUT",
              headers,
              body: JSON.stringify({ enabled: snapshot.enabled }),
              signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
            });
            if (!enabledRes.ok) return `HTTP ${enabledRes.status}`;
            const scopeRes = await fetchFn(`${legacyBase}/api/model-tiers`, {
              method: "PUT",
              headers,
              body: JSON.stringify({ scope: { kind: "global" }, config: snapshot.global }),
              signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
            });
            return scopeRes.ok ? null : `HTTP ${scopeRes.status}`;
          },
          catch: (error) => (error instanceof Error ? error.message : String(error)),
        }).pipe(Effect.catch((message) => Effect.succeed(message)));

      const fetchPeerSnapshot = (
        baseUrl: string,
        token: string,
        peer: LinkedEnvironment,
      ): Effect.Effect<GlobalModelStackSyncSnapshot | null> =>
        Effect.tryPromise({
          try: async () => {
            const res = await fetchFn(`${proxyBase(baseUrl, peer.id)}/api/model-tiers/sync`, {
              method: "GET",
              headers: { authorization: `Bearer ${token}` },
              signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
            });
            if (!res.ok) return null;
            const decoded = decodeSyncSnapshot(await res.json());
            return decoded._tag === "Some" ? decoded.value : null;
          },
          catch: () => null,
        }).pipe(Effect.catch(() => Effect.succeed(null)));

      const pushToList = Effect.fn("ModelStackSyncService.pushToList")(function* (
        baseUrl: string,
        token: string,
        peers: ReadonlyArray<LinkedEnvironment>,
        snapshot: GlobalModelStackSyncSnapshot,
      ) {
        const results = yield* Effect.all(
          peers.map((peer) =>
            pushSnapshotToPeer(baseUrl, token, peer, snapshot).pipe(
              Effect.map((error) => ({ peer, error })),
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

        const target = yield* listPeers();
        if (target === null || target.peers.length === 0) return { synced: [], failed: [] };

        return yield* pushToList(
          target.session.issuer,
          target.session.token,
          target.peers,
          snapshot,
        );
      });

      const reconcile = Effect.fn("ModelStackSyncService.reconcile")(function* () {
        const target = yield* listPeers();
        if (target === null || target.peers.length === 0) return { synced: [], failed: [] };

        const local = yield* modelTiers.getGlobalSyncSnapshot();
        const remoteEntries = yield* Effect.all(
          target.peers.map((peer) =>
            fetchPeerSnapshot(target.session.issuer, target.session.token, peer).pipe(
              Effect.map((snapshot) => ({ peer, snapshot })),
            ),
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
        return yield* pushToList(target.session.issuer, target.session.token, behind, winning);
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
