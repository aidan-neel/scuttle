import {
  type EnvironmentConnection,
  type EnvironmentId,
  RELAY_FRAME_LIMIT,
  type RemoteFailureReason,
  RpcResponse,
  ServerPushEvent,
  type SubscribeFilter,
  WsTicketResponse,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { CloudFetch } from "../../../cloud/cloudClient.ts";
import { directOptions } from "./reachabilityGuard.ts";
import type { RemoteAccess } from "./remoteAccess.ts";
import { readRemoteBody, RELAY_TIMEOUT_MS, type RemoteRoute } from "./transportRace.ts";

export interface RemoteSocketHandlers {
  readonly onOpen?: () => void;
  readonly onSubscribed?: () => void;
  readonly onEvent?: (event: ServerPushEvent) => void;
  readonly onStateChange?: (connection: EnvironmentConnection) => void;
  readonly filter?: SubscribeFilter;
}

export type RemoteSocketFactory = (
  url: string,
  options?: ReturnType<typeof directOptions>,
) => WebSocket;

type SocketFailure = { readonly reason: RemoteFailureReason; readonly detail: string };

const offline: SocketFailure = {
  reason: "offline",
  detail: "The remote socket disconnected. Reconnecting.",
};
const rejected: SocketFailure = {
  reason: "rejected",
  detail: "Scuttle Connect declined the socket ticket.",
};
const decodeTicket = Schema.decodeUnknownOption(Schema.fromJsonString(WsTicketResponse));
const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(ServerPushEvent));
const decodeResponse = Schema.decodeUnknownOption(Schema.fromJsonString(RpcResponse));

const mintTicket = (id: EnvironmentId, access: RemoteAccess, fetch: CloudFetch) =>
  Effect.gen(function* () {
    const url = access.cloudBaseUrl() + access.relayWsTicketPath(id);
    const response = yield* Effect.tryPromise({
      try: async (signal) => {
        const res = await fetch(url, {
          method: "POST",
          redirect: "manual",
          headers: access.signRelayHeaders(url),
          signal: AbortSignal.any([signal, AbortSignal.timeout(RELAY_TIMEOUT_MS)]),
        });

        if (!res.ok) {
          void res.body?.cancel();
          return { status: res.status };
        }

        const body = await readRemoteBody(res, 4096);

        return { status: res.status, ticket: decodeTicket(body?.toString()) };
      },
      catch: () => offline,
    });

    if (response.status === 401 && !(yield* access.confirmSessionStillValid(fetch))) {
      return yield* Effect.fail<SocketFailure>({
        reason: "signed-out",
        detail: "Sign in to Scuttle Connect again.",
      });
    }

    if (response.ticket?._tag !== "Some") return yield* Effect.fail(rejected);

    return response.ticket.value.ticket;
  });

export const makeRemoteSocket = (options: {
  readonly id: EnvironmentId;
  readonly access: RemoteAccess;
  readonly fetch: CloudFetch;
  readonly socketFactory: RemoteSocketFactory;
  readonly route: () => Effect.Effect<RemoteRoute, SocketFailure>;
  readonly setState: (state: EnvironmentConnection) => void;
}) => {
  const { id, access, fetch, socketFactory } = options;
  const subscribers = new Set<RemoteSocketHandlers>();
  let state: EnvironmentConnection = { kind: "connecting" };
  let socket: WebSocket | undefined;
  let attempt = 0;
  let pendingFilterId: string | undefined;

  const notify = (send: (subscriber: RemoteSocketHandlers) => void) => {
    for (const subscriber of subscribers) {
      try {
        send(subscriber);
      } catch {
        // A subscriber cannot prevent delivery to other consumers.
      }
    }
  };

  const transition = (next: EnvironmentConnection) => {
    state = next;
    options.setState(next);
    notify((subscriber) => subscriber.onStateChange?.(next));
  };

  const send = (message: object) => {
    try {
      socket?.send(JSON.stringify(message));
    } catch {
      socket?.close();
    }
  };

  const updateFilter = () => {
    if (state.kind !== "connected") return;
    const threadIds = new Set<string>();
    pendingFilterId = crypto.randomUUID();

    for (const { filter } of subscribers) {
      if (filter?.kind !== "workers") {
        send({ kind: "subscribe", id: pendingFilterId, filter: { kind: "all" } });
        return;
      }
      for (const threadId of filter.threadIds) threadIds.add(threadId);
    }

    send({
      kind: "subscribe",
      id: pendingFilterId,
      filter: { kind: "workers", threadIds: [...threadIds] },
    });
  };

  const listen = (ws: WebSocket, route: RemoteRoute) =>
    Effect.callback<never, SocketFailure>((resume) => {
      socket = ws;
      let ping: ReturnType<typeof setInterval> | undefined;
      const clean = () => {
        clearTimeout(watchdog);
        clearInterval(ping);
        ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
        socket = undefined;
        ws.close();
      };

      const disconnected = () => {
        clean();
        resume(Effect.fail(offline));
      };
      const watchdog = setTimeout(disconnected, RELAY_TIMEOUT_MS);

      ws.onopen = () => {
        clearTimeout(watchdog);
        attempt = 0;
        ping = setInterval(() => send({ kind: "ping", id: crypto.randomUUID() }), 25_000);
        transition({ kind: "connected", route: route.route, rttMs: route.rttMs });
        updateFilter();
        notify((subscriber) => subscriber.onOpen?.());
      };
      ws.onmessage = ({ data }) => {
        if (typeof data !== "string" || data.length > RELAY_FRAME_LIMIT) return ws.close();
        const event = decodeEvent(data);
        if (event._tag === "Some") return notify((subscriber) => subscriber.onEvent?.(event.value));
        if (pendingFilterId === undefined) return;
        const response = decodeResponse(data);
        if (
          response._tag !== "Some" ||
          response.value.kind !== "response" ||
          response.value.id !== pendingFilterId
        )
          return;
        pendingFilterId = undefined;
        notify((subscriber) => subscriber.onSubscribed?.());
      };

      ws.onclose = ws.onerror = disconnected;

      return Effect.sync(clean);
    });

  const connect = Effect.gen(function* () {
    transition({ kind: "connecting" });
    const route = yield* options.route();
    const url =
      route.route === "relay"
        ? access.relayWsUrl(id, yield* mintTicket(id, access, fetch))
        : `${route.baseUrl.replace(/^http/, "ws")}/ws`;
    const ws = yield* Effect.try({
      try: () =>
        route.route === "relay" ? socketFactory(url) : socketFactory(url, directOptions(route)),
      catch: () => offline,
    });

    return yield* listen(ws, route);
  });

  const run = Effect.forever(
    connect.pipe(
      Effect.catch((failure) => {
        transition({ kind: "unavailable", reason: failure.reason, message: failure.detail });
        const delay = Math.min(
          30_000,
          1000 * 2 ** Math.min(attempt++, 5) * (0.8 + Math.random() * 0.4),
        );

        return Effect.sleep(delay);
      }),
    ),
  );

  const add = (handlers: RemoteSocketHandlers) => {
    const subscriber = { ...handlers };
    subscribers.add(subscriber);
    if (state.kind !== "connected") return subscriber;

    updateFilter();
    subscriber.onStateChange?.(state);
    subscriber.onOpen?.();

    return subscriber;
  };

  const remove = (subscriber: RemoteSocketHandlers) => {
    subscribers.delete(subscriber);
    if (subscribers.size > 0) updateFilter();

    return subscribers.size;
  };

  return { run, add, remove };
};
