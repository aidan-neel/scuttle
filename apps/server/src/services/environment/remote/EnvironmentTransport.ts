import {
  type EnvironmentBinding,
  type EnvironmentConnection,
  type EnvironmentId,
  type FleetEnvironmentList,
  isLinkEnvironmentId,
  isSshEnvironmentId,
  type LinkedEnvironment,
  RELAY_BODY_LIMIT,
  RemoteFailureReason,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { CloudFetch } from "../../../cloud/cloudClient.ts";
import { CloudStateStore } from "../../../cloud/cloudStateStore.ts";
import { CloudSyncService } from "../../../cloud/CloudSyncService.ts";
import { ServerConfig } from "../../../config.ts";
import { type SshEndpointUse, SshEnvironmentService } from "../ssh/SshEnvironmentService.ts";
import { sshFleetEnvironment } from "../ssh/sshFleet.ts";
import { type EnvironmentLinks, makeEnvironmentLinks } from "./environmentLinks.ts";
import { isLeadRequest } from "./leadLinkPaths.ts";
import { directOptions, type ResolveAddresses } from "./reachabilityGuard.ts";
import { makeRemoteAccess } from "./remoteAccess.ts";
import { readRemoteReason } from "./remoteReason.ts";
import {
  makeRemoteSocket,
  type RemoteSocketFactory,
  type RemoteSocketHandlers,
} from "./remoteSocket.ts";
import {
  DEFAULT_REMOTE_REQUEST_TIMEOUT_MS,
  makeTransportRace,
  readRemoteBody,
  type RemoteRoute,
} from "./transportRace.ts";

export class RemoteTransportError extends Schema.TaggedError<RemoteTransportError>()(
  "RemoteTransportError",
  {
    reason: RemoteFailureReason,
    detail: Schema.String,
    status: Schema.optionalKey(Schema.Number),
    /** An earlier attempt got no clear answer, so the target may still have handled the request. */
    retried: Schema.optionalKey(Schema.Boolean),
  },
) {
  override get message() {
    return this.detail;
  }
}

export interface RemoteRequestInit {
  readonly method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  readonly path: string;
  readonly body?: unknown;
  readonly headers?: RequestInit["headers"];
  readonly idempotent?: boolean;
  readonly requestId?: string;
  readonly allowLegacyRelay?: boolean;
  readonly timeoutMs?: number;
  /** Whether this request may open or keep open an on-demand SSH host. Defaults to `connect`. */
  readonly sshUse?: SshEndpointUse | undefined;
}

export interface RemoteHttpResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly body: Buffer;
}

export interface EnvironmentTransportOptions {
  readonly credsPath?: string | null | undefined;
  readonly remoteFetch?: CloudFetch | undefined;
  readonly remoteSocketFactory?: RemoteSocketFactory | undefined;
  readonly resolveAddresses?: ResolveAddresses | undefined;
  readonly now?: (() => number) | undefined;
}

type Result<A> = Effect.Effect<A, RemoteTransportError>;

export class EnvironmentTransport extends Context.Service<
  EnvironmentTransport,
  {
    readonly self: () => Effect.Effect<EnvironmentBinding | null>;
    readonly selfId: () => Effect.Effect<EnvironmentId | null>;
    /** Machines that connect to this one, which it may have no other way to reach. */
    readonly links: EnvironmentLinks;
    readonly listFleet: (options?: {
      readonly fresh?: boolean;
    }) => Effect.Effect<FleetEnvironmentList>;
    readonly connection: (id: EnvironmentId) => Effect.Effect<EnvironmentConnection>;
    readonly request: (id: EnvironmentId, init: RemoteRequestInit) => Result<RemoteHttpResponse>;
    readonly call: <A>(
      id: EnvironmentId,
      init: RemoteRequestInit,
      schema: Schema.Decoder<A>,
    ) => Result<A>;
    readonly subscribe: (id: EnvironmentId, handlers: RemoteSocketHandlers) => Result<() => void>;
  }
>()("scuttle/server/EnvironmentTransport") {}

const failure = (reason: RemoteFailureReason, detail: string) =>
  new RemoteTransportError({ reason, detail });
const signedOut = () => failure("signed-out", "Sign in to Scuttle Connect and try again.");
const tooLarge = () =>
  failure("too-large", "The remote request or response exceeds the relay limit.");

const httpFailure = (status: number, remoteReason: string | null) => {
  let reason: RemoteFailureReason = "rejected";
  if (status === 404 || status === 405) reason = "outdated";
  if (status === 413) reason = "too-large";
  if (status === 408 || status === 504) reason = "timeout";
  if (status === 502 || status === 503) reason = "offline";

  return new RemoteTransportError({
    reason,
    detail: `Remote request failed with HTTP ${status}${remoteReason ? `: ${remoteReason}` : "."}`,
    status,
  });
};

const networkFailure = (error: unknown) =>
  error instanceof Error && error.name === "TimeoutError"
    ? failure("timeout", "The remote request timed out.")
    : failure("offline", "Could not reach the remote environment.");

const afterRetry = ({ reason, detail, status }: RemoteTransportError) =>
  new RemoteTransportError({
    reason,
    detail,
    retried: true,
    ...(status === undefined ? {} : { status }),
  });

type RemoteBody = string | Uint8Array<ArrayBuffer>;

const isBytes = (body: unknown): body is Uint8Array<ArrayBuffer> =>
  body instanceof Uint8Array && body.buffer instanceof ArrayBuffer;

const prepareBody = (init: RemoteRequestInit) =>
  Effect.try({
    try: (): RemoteBody | undefined =>
      typeof init.body === "string" || isBytes(init.body) ? init.body : JSON.stringify(init.body),
    catch: () => failure("rejected", "The remote request must be valid JSON."),
  });

export const layer = (options: EnvironmentTransportOptions = {}) =>
  Layer.effect(
    EnvironmentTransport,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const store = yield* CloudStateStore;
      const cloud = yield* CloudSyncService;
      const ssh = yield* SshEnvironmentService;
      const scope = yield* Effect.scope;
      const access = makeRemoteAccess(store, config, options.credsPath);
      const fetchFn: CloudFetch = options.remoteFetch ?? fetch;
      const race = makeTransportRace({
        access,
        fetch: fetchFn,
        now: options.now,
        resolveAddresses: options.resolveAddresses,
      });
      const states = new Map<EnvironmentId, EnvironmentConnection>();
      const sockets = new Map<
        EnvironmentId,
        { socket: ReturnType<typeof makeRemoteSocket>; stop: () => void }
      >();

      const unsubscribe = access.onSessionChange(() => {
        for (const [id, { stop }] of sockets) {
          if (isSshEnvironmentId(id)) continue;
          stop();
          sockets.delete(id);
        }
        for (const id of states.keys()) if (!isSshEnvironmentId(id)) states.delete(id);
      });
      yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));

      const links = makeEnvironmentLinks();
      yield* Effect.addFinalizer(() => Effect.sync(links.dispose));

      const self = Effect.fn("EnvironmentTransport.self")(() =>
        Effect.sync(access.selfEnvironment),
      );

      const selfId = Effect.fn("EnvironmentTransport.selfId")(() =>
        Effect.sync(access.selfEnvironmentId),
      );

      const cached = (id: EnvironmentId): EnvironmentConnection =>
        states.get(id) ?? { kind: "idle" };

      const connection = Effect.fn("EnvironmentTransport.connection")((id: EnvironmentId) =>
        Effect.sync(() => cached(id)),
      );

      const listFleet = Effect.fn("EnvironmentTransport.listFleet")(function* (options?: {
        readonly fresh?: boolean;
      }) {
        const selfEnvironmentId = access.selfEnvironmentId();
        const { environments } = yield* cloud
          .listEnvironments(options)
          .pipe(Effect.orElseSucceed(() => ({ environments: [] })));
        const linked = environments.map((environment) => ({
          environment,
          isSelf: environment.id === selfEnvironmentId,
          connection: cached(environment.id),
        }));

        return {
          selfEnvironmentId,
          environments: [...linked, ...(yield* ssh.list()).map(sshFleetEnvironment)],
        };
      });

      const lookup = Effect.fn("EnvironmentTransport.lookup")(function* (id: EnvironmentId) {
        if (id === access.selfEnvironmentId() || id === "." || id === "..") {
          return yield* failure("rejected", "Choose a remote environment.");
        }

        const { environments } = yield* cloud
          .listEnvironments()
          .pipe(
            Effect.mapError((error) =>
              error._tag === "CloudSignedOutError"
                ? signedOut()
                : failure("offline", "Could not load linked environments."),
            ),
          );
        const peer = environments.find((env) => env.id === id);
        if (!peer)
          return yield* failure("not-linked", "Link the target environment in Scuttle Connect.");

        return peer;
      });

      const choose = Effect.fn("EnvironmentTransport.choose")(function* (
        peer: LinkedEnvironment,
        exclude?: RemoteRoute["route"],
        allowLegacyRelay = false,
      ): Effect.fn.Return<RemoteRoute, RemoteTransportError> {
        const result = yield* race(peer, exclude, allowLegacyRelay);
        if (result.route !== "unavailable") return result;

        return yield* failure(result.reason, result.message);
      });

      const sshRoute = Effect.fn("EnvironmentTransport.sshRoute")(function* (
        id: EnvironmentId,
        use?: SshEndpointUse,
      ) {
        const endpoint = yield* ssh
          .endpoint(id, use)
          .pipe(
            Effect.mapError((error) =>
              failure(error.reason === "not_found" ? "not-linked" : "offline", error.detail),
            ),
          );

        return { route: "ssh", ...endpoint } satisfies RemoteRoute;
      });

      type PickRoute = (
        exclude?: RemoteRoute["route"],
        allowLegacyRelay?: boolean,
      ) => Result<RemoteRoute>;

      /** Finds the environment once, then picks a route to it for each attempt. */
      const routesTo = Effect.fn("EnvironmentTransport.routesTo")(function* (
        id: EnvironmentId,
        sshUse?: SshEndpointUse,
      ): Effect.fn.Return<PickRoute, RemoteTransportError> {
        if (isSshEnvironmentId(id)) return () => sshRoute(id, sshUse);
        if (isLinkEnvironmentId(id))
          return yield* failure("offline", "That machine isn't connected right now.");
        const peer = yield* lookup(id);

        return (exclude, allowLegacyRelay) => choose(peer, exclude, allowLegacyRelay);
      });

      const send = Effect.fn("EnvironmentTransport.send")(function* (
        route: RemoteRoute,
        init: RemoteRequestInit,
        body: RemoteBody | undefined,
      ) {
        if (route.route !== "ssh" && !access.hasSession()) return yield* signedOut();

        const url = route.baseUrl + init.path;
        const response = yield* Effect.tryPromise({
          try: async (signal) => {
            const headers = new Headers(init.headers);
            for (const name of [
              "authorization",
              "cookie",
              "host",
              "proxy-authorization",
              "content-length",
            ])
              headers.delete(name);
            if (body !== undefined && !headers.has("content-type"))
              headers.set("content-type", "application/json");

            const result = await fetchFn(url, {
              method: init.method,
              redirect: "manual",
              ...(route.route === "relay"
                ? { headers: access.signRelayHeaders(url, headers) }
                : directOptions(route, headers)),
              ...(body === undefined ? {} : { body }),
              signal: AbortSignal.any([
                signal,
                AbortSignal.timeout(init.timeoutMs ?? DEFAULT_REMOTE_REQUEST_TIMEOUT_MS),
              ]),
            });
            if (!result.ok) {
              return { status: result.status, remoteReason: await readRemoteReason(result) };
            }

            return {
              status: result.status,
              headers: result.headers,
              body: await readRemoteBody(result, RELAY_BODY_LIMIT),
            };
          },
          catch: networkFailure,
        });

        if (
          response.status === 401 &&
          route.route === "relay" &&
          !(yield* access.confirmSessionStillValid(fetchFn))
        ) {
          return yield* signedOut();
        }
        if (!response.headers) return yield* httpFailure(response.status, response.remoteReason);
        if (!response.body) return yield* tooLarge();

        return { status: response.status, headers: response.headers, body: response.body };
      });

      const sendOverLink = Effect.fn("EnvironmentTransport.sendOverLink")(function* (
        id: EnvironmentId,
        { method, path, body, timeoutMs }: RemoteRequestInit,
      ) {
        const outcome = yield* Effect.promise(() =>
          links.send(
            id,
            { method: method === "GET" ? "GET" : "POST", path, body: body ?? null },
            timeoutMs ?? DEFAULT_REMOTE_REQUEST_TIMEOUT_MS,
          ),
        );
        if (outcome.kind === "offline")
          return yield* failure("offline", "That machine isn't connected right now.");
        if (outcome.kind === "timeout")
          return yield* failure("timeout", "The remote request timed out.");

        const answer = Buffer.from(JSON.stringify(outcome.body));
        if (outcome.status >= 400) {
          const reason = yield* Effect.promise(() => readRemoteReason(new Response(answer)));
          return yield* httpFailure(outcome.status, reason);
        }
        return { status: outcome.status, headers: new Headers(), body: answer };
      });

      const perform = Effect.fn("EnvironmentTransport.perform")(function* (
        id: EnvironmentId,
        init: RemoteRequestInit,
      ) {
        const path = URL.parse(init.path, "https://remote.invalid");
        if (
          !init.path.startsWith("/api/") ||
          !path?.pathname.startsWith("/api/") ||
          /[\\#\p{Cc}]/u.test(init.path)
        ) {
          return yield* failure("rejected", "Only remote API paths are allowed.");
        }
        const body = yield* prepareBody(init);
        if (body !== undefined && Buffer.byteLength(body) > RELAY_BODY_LIMIT)
          return yield* tooLarge();

        if (isLeadRequest(init) && links.isConnected(id)) return yield* sendOverLink(id, init);

        const pickRoute = yield* routesTo(id, init.sshUse);
        const route = yield* pickRoute(undefined, init.allowLegacyRelay);
        const attempt = (target: RemoteRoute) =>
          send(target, init, body).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                if (!sockets.has(id))
                  states.set(id, { kind: "connected", route: target.route, rttMs: target.rttMs });
              }),
            ),
          );

        return yield* attempt(route).pipe(
          Effect.catch((error) => {
            const retry =
              init.method === "GET" || init.idempotent === true || init.requestId !== undefined;
            if (!retry || (error.reason !== "offline" && error.reason !== "timeout"))
              return Effect.fail(error);

            return pickRoute(route.route, init.allowLegacyRelay).pipe(
              Effect.mapError(() => error),
              Effect.flatMap((next) => attempt(next).pipe(Effect.mapError(afterRetry))),
            );
          }),
        );
      });

      const request = Effect.fn("EnvironmentTransport.request")(function* (
        id: EnvironmentId,
        init: RemoteRequestInit,
      ) {
        return yield* perform(id, init).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (!sockets.has(id))
                states.set(id, {
                  kind: "unavailable",
                  reason: error.reason,
                  message: error.detail,
                });
            }),
          ),
        );
      });

      const call = Effect.fn("EnvironmentTransport.call")(function* <A>(
        id: EnvironmentId,
        init: RemoteRequestInit,
        schema: Schema.Decoder<A>,
      ) {
        const response = yield* request(id, init);
        const unreadable = () =>
          failure("outdated", "The remote response is incompatible. Update Scuttle on the target.");
        const json: unknown = yield* Effect.try({
          try: () => JSON.parse(response.body.toString()),
          catch: unreadable,
        });

        return yield* Schema.decodeUnknownEffect(schema)(json).pipe(Effect.mapError(unreadable));
      });

      const subscribe = Effect.fn("EnvironmentTransport.subscribe")(function* (
        id: EnvironmentId,
        handlers: RemoteSocketHandlers,
      ) {
        // A link reports its own changes, so there is no socket to open.
        if (isLinkEnvironmentId(id)) return () => undefined;
        yield* routesTo(id);
        let entry = sockets.get(id);

        if (!entry) {
          const socket = makeRemoteSocket({
            id,
            access,
            fetch: fetchFn,
            socketFactory: options.remoteSocketFactory ?? ((url, init) => new WebSocket(url, init)),
            route: () =>
              routesTo(id, "background").pipe(Effect.flatMap((pickRoute) => pickRoute())),
            setState: (state) => states.set(id, state),
          });
          const fiber = yield* Effect.forkIn(socket.run, scope);
          entry = { socket, stop: () => fiber.interruptUnsafe() };
          sockets.set(id, entry);
        }

        const current = entry;
        const subscriber = current.socket.add(handlers);
        let removed = false;

        return () => {
          if (removed || sockets.get(id) !== current) return;
          removed = true;
          if (current.socket.remove(subscriber) > 0) return;

          current.stop();
          sockets.delete(id);
          states.delete(id);
        };
      });

      return EnvironmentTransport.of({
        self,
        selfId,
        links,
        listFleet,
        connection,
        request,
        call,
        subscribe,
      });
    }),
  );
