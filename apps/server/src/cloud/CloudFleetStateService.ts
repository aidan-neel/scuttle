import {
  CloudAgent,
  CloudAgentsSnapshot,
  CloudGlobalAgentContext,
  CloudThread,
  CloudThreadDetailResponse,
  CloudThreadsSnapshot,
  type CloudThreadsQuery,
  cloudThreadsSearch,
  type ServerPushEvent,
  type SwapCloudEnvironmentRequest,
  type UpdateCloudAgentRequest,
  type UpdateCloudThreadRequest,
} from "@scuttle/contracts";
import { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ServerConfig } from "../config.ts";
import { SqliteDatabase } from "../persistence/Sqlite.ts";
import {
  readGlobalAgentContext,
  writeGlobalAgentContext,
} from "../services/agent/globalAgentContextStore.ts";
import { readAgentById } from "../services/agent/agentStore.ts";
import { EnvironmentTransport } from "../services/environment/remote/EnvironmentTransport.ts";
import { EventBus } from "../services/EventBus.ts";
import { scanLocalGitProjects } from "../services/localGitProjects.ts";
import { ProjectService } from "../services/ProjectService.ts";
import { readThreadById } from "../services/threadStore.ts";
import { type CloudCall, type CloudFetch, makeCloudClient } from "./cloudClient.ts";
import { type CloudError, CloudRequestError, CloudSignedOutError } from "./cloudErrors.ts";
import { makeFleetCache } from "./cloudFleetCache.ts";
import { localFleet } from "./cloudFleetExport.ts";
import {
  applyAgentMetadata,
  applyThreadMetadata,
  removeLocalAgent,
  removeLocalThread,
} from "./cloudFleetMaterialize.ts";
import { makeReconciler, unsupported } from "./cloudFleetReconcile.ts";
import { type CloudAuth, makeCloudSession } from "./cloudSession.ts";
import { CloudStateStore } from "./cloudStateStore.ts";

export interface CloudFleetStateOptions {
  readonly autoSync?: boolean;
  readonly fetch?: CloudFetch | undefined;
  readonly now?: (() => Date) | undefined;
}

type Result<A> = Effect.Effect<A, CloudError>;

export class CloudFleetStateService extends Context.Service<
  CloudFleetStateService,
  {
    readonly listCloudAgents: () => Result<CloudAgentsSnapshot>;
    readonly listCloudThreads: (query?: CloudThreadsQuery) => Result<CloudThreadsSnapshot>;
    readonly getCloudThreadDetail: (id: string) => Result<CloudThreadDetailResponse>;
    readonly syncCloudAgents: () => Result<CloudAgentsSnapshot>;
    readonly syncCloudThreads: () => Result<CloudThreadsSnapshot>;
    readonly sync: () => Result<void>;
    readonly swapAgentEnvironment: (
      id: string,
      input: SwapCloudEnvironmentRequest,
    ) => Result<CloudAgent>;
    readonly swapThreadEnvironment: (
      id: string,
      input: SwapCloudEnvironmentRequest,
    ) => Result<CloudThread>;
    readonly updateCloudThread: (
      id: string,
      input: UpdateCloudThreadRequest,
    ) => Result<CloudThread>;
    readonly deleteCloudThread: (id: string) => Result<void>;
    readonly updateCloudAgent: (id: string, input: UpdateCloudAgentRequest) => Result<CloudAgent>;
    readonly deleteCloudAgent: (id: string) => Result<void>;
  }
>()("scuttle/server/CloudFleetStateService") {}

const transient = (error: CloudError) =>
  unsupported(error) ||
  error._tag === "CloudUnavailableError" ||
  (error._tag === "CloudRequestError" && (error.status >= 500 || error.status === 408));

const changesFleet = (event: ServerPushEvent) => {
  switch (event.kind) {
    case "turn.upserted":
      return event.turn.status !== "running";
    case "agent.upserted":
    case "agent.deleted":
    case "agent.memory.upserted":
    case "agent.memory.deleted":
    case "agent.issue.upserted":
    case "agent.issue.deleted":
    case "thread.upserted":
    case "thread.deleted":
    case "thread.environmentHandoff":
    case "globalAgentContext.updated":
      return true;
    default:
      return false;
  }
};

const time = (value: string | null) => (value ? Date.parse(value) : -Infinity);
const recordPath = (kind: "agents" | "threads", id: string) =>
  `/v1/${kind}/${encodeURIComponent(id)}`;

export const layer = (options: CloudFleetStateOptions = {}) =>
  Layer.effect(
    CloudFleetStateService,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const { db } = yield* SqliteDatabase;
      const bus = yield* EventBus;
      const projects = yield* ProjectService;
      const transport = yield* EnvironmentTransport;
      const store = yield* CloudStateStore;
      const session = makeCloudSession(store, () => config.cloud.url);
      const client = makeCloudClient(options.fetch ?? fetch);
      const cache = makeFleetCache(db);
      const lock = yield* Semaphore.make(1);
      const now = options.now ?? (() => new Date());

      const useAccount = () => {
        const active = session.activeSession();
        if (active) cache.useAccount(active.issuer, active.user.id);

        return active;
      };

      const request = <A>(
        auth: CloudAuth,
        method: CloudCall["method"],
        path: string,
        schema: Schema.Decoder<A>,
        body?: unknown,
      ) =>
        Effect.gen(function* () {
          if (session.activeSession()?.token !== auth.token)
            return yield* new CloudSignedOutError();
          const result = yield* client.request({ ...auth, method, path, body }, schema);
          if (session.activeSession()?.token !== auth.token)
            return yield* new CloudSignedOutError();

          return result;
        });

      const detail = (auth: CloudAuth, id: string) =>
        Effect.gen(function* () {
          const value = yield* request(
            auth,
            "GET",
            recordPath("threads", id),
            CloudThreadDetailResponse,
          );
          if (value.thread.id !== id || value.turns.some((t) => t.threadId !== id)) {
            return yield* new CloudRequestError({
              status: 502,
              detail: "Connect returned a different thread. Refresh the fleet.",
            });
          }
          cache.threads.save([value.thread]);

          return value;
        });

      const listCloudAgents = Effect.fn("CloudFleetStateService.listCloudAgents")(function* () {
        useAccount();

        return yield* session.authed((auth) =>
          request(auth, "GET", "/v1/agents", CloudAgentsSnapshot).pipe(
            Effect.tap((snapshot) =>
              Effect.sync(() => cache.agents.save(snapshot.agents, snapshot.syncedAt, true)),
            ),
            Effect.catchIf(transient, () => Effect.sync(cache.listAgents)),
          ),
        );
      });

      const listCloudThreads = Effect.fn("CloudFleetStateService.listCloudThreads")(function* (
        query: CloudThreadsQuery = {},
      ) {
        useAccount();
        const search = cloudThreadsSearch(query);

        return yield* session.authed((auth) =>
          request(auth, "GET", "/v1/threads" + search, CloudThreadsSnapshot).pipe(
            Effect.tap((snapshot) =>
              Effect.sync(() => cache.threads.save(snapshot.threads, snapshot.syncedAt, !search)),
            ),
            Effect.catchIf(transient, () => Effect.sync(() => cache.listThreads(query))),
          ),
        );
      });

      const getCloudThreadDetail = Effect.fn("CloudFleetStateService.getCloudThreadDetail")(
        function* (id: string) {
          useAccount();

          return yield* session.authed((auth) => detail(auth, id));
        },
      );

      const syncContext = (auth: CloudAuth) =>
        Effect.gen(function* () {
          const path = "/v1/global-agent-context";
          let remote = yield* request(auth, "GET", path, CloudGlobalAgentContext);
          const local = readGlobalAgentContext(db);
          if (time(local.updatedAt) > time(remote.updatedAt)) {
            remote = yield* request(auth, "PUT", path, CloudGlobalAgentContext, local);
          }
          if (
            remote.updatedAt &&
            time(remote.updatedAt) > time(readGlobalAgentContext(db).updatedAt)
          ) {
            const context = writeGlobalAgentContext(
              db,
              { content: remote.content },
              remote.updatedAt,
            );
            bus.publishSync({ kind: "globalAgentContext.updated", context });
          }
        }).pipe(Effect.catchIf(unsupported, () => Effect.void));

      const prepare = (auth: CloudAuth) =>
        Effect.gen(function* () {
          const binding = yield* transport.self();
          const self = binding?.id ?? null;
          const all = yield* projects.list();
          const repos = yield* scanLocalGitProjects(all);
          const local = localFleet(db, cache, self, repos);
          const load = (id: string) => detail(auth, id);
          const apply = makeReconciler(db, bus, projects, binding, all, repos, load, cache);

          const agents = Effect.gen(function* () {
            let snapshot: CloudAgentsSnapshot | undefined;
            for (const batch of local.exportAgents()) {
              snapshot = yield* request(
                auth,
                "POST",
                "/v1/agents/sync",
                CloudAgentsSnapshot,
                batch,
              );
            }
            if (!snapshot) return cache.listAgents();
            cache.agents.save(snapshot.agents, snapshot.syncedAt, true);
            for (const agent of snapshot.agents) yield* apply.applyAgent(agent);

            return snapshot;
          }).pipe(Effect.catchIf(unsupported, () => Effect.sync(cache.listAgents)));

          const threads = Effect.gen(function* () {
            let snapshot: CloudThreadsSnapshot | undefined;
            for (const batch of local.exportThreads()) {
              snapshot = yield* request(
                auth,
                "POST",
                "/v1/threads/sync",
                CloudThreadsSnapshot,
                batch,
              );
            }
            if (!snapshot) return cache.listThreads();
            cache.threads.save(snapshot.threads, snapshot.syncedAt, true);
            for (const thread of snapshot.threads) yield* apply.applyThread(thread);

            return snapshot;
          }).pipe(Effect.catchIf(unsupported, () => Effect.sync(cache.listThreads)));

          return { self, agents, threads, ...apply };
        });

      const run = <A>(work: (auth: CloudAuth) => Result<A>) =>
        lock.withPermit(
          Effect.gen(function* () {
            useAccount();

            return yield* session.authed(work);
          }),
        );

      const syncCloudAgents = Effect.fn("CloudFleetStateService.syncCloudAgents")(() =>
        run((auth) => prepare(auth).pipe(Effect.flatMap((f) => f.agents))),
      );
      const syncCloudThreads = Effect.fn("CloudFleetStateService.syncCloudThreads")(() =>
        run((auth) => prepare(auth).pipe(Effect.flatMap((f) => f.threads))),
      );
      const sync = Effect.fn("CloudFleetStateService.sync")(() =>
        run((auth) =>
          Effect.gen(function* () {
            const fleet = yield* prepare(auth);
            yield* fleet.agents;
            yield* fleet.threads;
            yield* syncContext(auth);
          }),
        ),
      );

      const notifyPeer = (id: string | null, self: string | null) =>
        Effect.gen(function* () {
          if (!id || id === self) return;
          const { environments } = yield* transport.listFleet();
          const peer = environments.find((entry) => entry.environment.id === id)?.environment;
          if (!peer || (peer.status !== "online" && !peer.relayConnected)) return;

          yield* transport.request(peer.id, {
            method: "POST",
            path: "/api/cloud/fleet/sync",
            allowLegacyRelay: true,
          });
        }).pipe(Effect.timeoutOption("5 seconds"), Effect.ignore);

      const swap = <A extends CloudAgent | CloudThread>(
        kind: "agents" | "threads",
        id: string,
        input: SwapCloudEnvironmentRequest,
        schema: Schema.Decoder<A>,
      ) =>
        run((auth) =>
          Effect.gen(function* () {
            const fleet = yield* prepare(auth);
            if (kind === "agents") yield* fleet.agents.pipe(Effect.ignore);
            yield* fleet.threads.pipe(Effect.ignore);

            const previous = kind === "agents" ? cache.agents.get(id) : cache.threads.get(id);
            yield* notifyPeer(previous?.environmentId ?? null, fleet.self);

            const body = { ...input, targetEnvironmentId: input.targetEnvironmentId ?? fleet.self };
            const saved = yield* request(
              auth,
              "POST",
              recordPath(kind, id) + "/environment",
              schema,
              body,
            );
            if (saved.id !== id || saved.environmentId !== body.targetEnvironmentId) {
              return yield* new CloudRequestError({
                status: 502,
                detail: "Connect returned a different binding. Refresh the fleet.",
              });
            }
            if ("primaryThreadId" in saved) {
              cache.agents.save([saved]);
              yield* fleet.applyAgent(saved, true);
            } else {
              cache.threads.save([saved]);
              yield* fleet.applyThread(saved, true);
            }
            yield* notifyPeer(saved.environmentId, fleet.self);

            return saved;
          }),
        );

      const swapAgentEnvironment = Effect.fn("CloudFleetStateService.swapAgentEnvironment")(
        function* (id: string, input: SwapCloudEnvironmentRequest) {
          const agent = cache.agents.get(id);
          if (agent?.isDefault) {
            const detail = `${agent.name} orchestrates every linked machine, so it can't be moved.`;
            return yield* new CloudRequestError({ status: 409, detail });
          }
          return yield* swap("agents", id, input, CloudAgent);
        },
      );
      const swapThreadEnvironment = Effect.fn("CloudFleetStateService.swapThreadEnvironment")(
        (id: string, input: SwapCloudEnvironmentRequest) => swap("threads", id, input, CloudThread),
      );

      const updateRecord = <A extends CloudAgent | CloudThread>(
        kind: "agents" | "threads",
        id: string,
        input: UpdateCloudThreadRequest | UpdateCloudAgentRequest,
        schema: Schema.Decoder<A>,
      ) =>
        run((auth) =>
          Effect.gen(function* () {
            const self = yield* transport.selfId();
            const saved = yield* request(auth, "PATCH", recordPath(kind, id), schema, input);
            if (saved.id !== id) {
              return yield* new CloudRequestError({
                status: 502,
                detail: `Connect returned a different ${kind === "agents" ? "agent" : "thread"}. Refresh the fleet.`,
              });
            }
            if ("primaryThreadId" in saved) {
              cache.agents.save([saved]);
              if (saved.environmentId === self) {
                const local = applyAgentMetadata(db, saved);
                if (local) bus.publishSync({ kind: "agent.upserted", agent: local });
              }
            } else {
              cache.threads.save([saved]);
              if (saved.environmentId === self) {
                const local = applyThreadMetadata(db, saved);
                if (local) bus.publishSync({ kind: "thread.upserted", thread: local });
              }
            }
            yield* notifyPeer(saved.environmentId, self);

            return saved;
          }),
        );

      const updateCloudThread = Effect.fn("CloudFleetStateService.updateCloudThread")(
        (id: string, input: UpdateCloudThreadRequest) =>
          updateRecord("threads", id, input, CloudThread),
      );
      const updateCloudAgent = Effect.fn("CloudFleetStateService.updateCloudAgent")(
        (id: string, input: UpdateCloudAgentRequest) =>
          updateRecord("agents", id, input, CloudAgent),
      );

      const deleteRecord = <A extends CloudAgent | CloudThread>(
        kind: "agents" | "threads",
        id: string,
        schema: Schema.Decoder<A>,
      ) =>
        run((auth) =>
          Effect.gen(function* () {
            const self = yield* transport.selfId();
            const cached = kind === "agents" ? cache.agents.get(id) : cache.threads.get(id);
            const result = yield* request(auth, "DELETE", recordPath(kind, id), Schema.Unknown);
            const returned = cached ? undefined : Schema.decodeUnknownOption(schema)(result);
            const previous = cached ?? (returned?._tag === "Some" ? returned.value : undefined);
            const local = kind === "threads" ? readThreadById(db, id) : readAgentById(db, id);
            const owner = previous?.environmentId ?? local?.environment?.id ?? self;
            const at = now().toISOString();
            const tombstone = previous ? { ...previous, deletedAt: at, updatedAt: at } : undefined;
            if (tombstone) {
              if ("primaryThreadId" in tombstone) cache.agents.save([tombstone]);
              else cache.threads.save([tombstone]);
            }
            if (owner === self) {
              if (kind === "agents") {
                const removed = removeLocalAgent(db, id);
                if (removed) bus.publishSync({ kind: "agent.deleted", agentId: AgentId.make(id) });
              } else {
                const removed = removeLocalThread(db, id);
                if (removed)
                  bus.publishSync({ kind: "thread.deleted", threadId: ThreadId.make(id) });
              }
            }
            yield* notifyPeer(owner, self);
          }),
        );

      const deleteCloudThread = Effect.fn("CloudFleetStateService.deleteCloudThread")(
        (id: string) => deleteRecord("threads", id, CloudThread),
      );
      const deleteCloudAgent = Effect.fn("CloudFleetStateService.deleteCloudAgent")((id: string) =>
        deleteRecord("agents", id, CloudAgent),
      );

      const changes = yield* Queue.sliding<void>(1);
      const subscribe = () =>
        bus.subscribe((event) => {
          if (!changesFleet(event)) return;
          // While signed out, the cache still belongs to the last account, which hears about the
          // deletion when it signs in again. Without this, its next sync would bring the record back.
          const active = useAccount();
          if (event.kind.endsWith(".deleted")) cache.recordDeletion(event, now().toISOString());
          if (active && options.autoSync) Queue.offerUnsafe(changes, undefined);
        });
      yield* Effect.acquireRelease(Effect.sync(subscribe), (unsubscribe) =>
        Effect.sync(unsubscribe),
      );

      if (options.autoSync) {
        const tick = sync().pipe(Effect.ignore);
        yield* Stream.fromQueue(changes).pipe(
          Stream.debounce("1500 millis"),
          Stream.runForEach(() => tick),
          Effect.forkScoped,
        );
        yield* tick.pipe(Effect.repeat(Schedule.spaced("60 seconds")), Effect.forkScoped);
      }

      return CloudFleetStateService.of({
        listCloudAgents,
        listCloudThreads,
        getCloudThreadDetail,
        syncCloudAgents,
        syncCloudThreads,
        sync,
        swapAgentEnvironment,
        swapThreadEnvironment,
        updateCloudThread,
        deleteCloudThread,
        updateCloudAgent,
        deleteCloudAgent,
      });
    }),
  );
