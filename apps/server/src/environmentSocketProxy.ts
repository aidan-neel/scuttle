import {
  type EnvironmentId,
  type RpcResponse,
  type ServerWsMessage,
  SubscribeFilter,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { decodeEnvironmentId } from "./environmentProxy.ts";
import { jsonError } from "./httpHelpers.ts";
import type { RemoteSocketHandlers } from "./services/environment/remote/remoteSocket.ts";
import { isTrustedOrigin } from "./trustedOrigin.ts";
import { matchesSubscribeFilter } from "./wsEventBatcher.ts";

const SOCKET_PATH = /^\/api\/environments\/([^/]+)\/ws$/;
const decodeSubscribe = Schema.decodeUnknownOption(
  Schema.Struct({
    kind: Schema.Literal("subscribe"),
    id: Schema.String,
    filter: SubscribeFilter,
  }),
);
const decodePing = Schema.decodeUnknownOption(
  Schema.Struct({
    kind: Schema.Literal("ping"),
    id: Schema.String,
  }),
);

export type EnvironmentSocketRoute =
  | { readonly kind: "none" }
  | { readonly kind: "reject"; readonly response: Response }
  | { readonly kind: "upgrade"; readonly environmentId: EnvironmentId };

export const routeEnvironmentSocket = (request: Request, url: URL): EnvironmentSocketRoute => {
  const match = SOCKET_PATH.exec(url.pathname);
  if (match === null) return { kind: "none" };
  if (!isTrustedOrigin(request.headers.get("origin"), url)) {
    return {
      kind: "reject",
      response: jsonError("Only Scuttle can subscribe to linked environments.", 403),
    };
  }
  if (request.method.toUpperCase() !== "GET") {
    return { kind: "reject", response: jsonError("Method not allowed.", 405) };
  }
  const environmentId = decodeEnvironmentId(match[1] ?? "");
  if (environmentId === null) {
    return { kind: "reject", response: jsonError("The environment id is not valid.", 400) };
  }
  return { kind: "upgrade", environmentId };
};

interface RelayClient {
  readonly send: (text: string) => void;
  readonly close: (code: number, reason: string) => void;
}

export interface EnvironmentSocketRelay {
  readonly open: (socket: RelayClient) => void;
  readonly message: (data: string | Uint8Array) => void;
  readonly close: () => void;
}

const sameFilter = (left: SubscribeFilter, right: SubscribeFilter): boolean => {
  if (left.kind === "all" || right.kind === "all") return left.kind === right.kind;
  if (left.kind !== right.kind) return false;
  if (left.threadIds.length !== right.threadIds.length) return false;
  const ids = new Set(left.threadIds);
  return right.threadIds.every((id) => ids.has(id));
};

/** What the shared remote socket is asked for; a watched-thread list is applied on this side. */
const remoteFilter = (filter: SubscribeFilter): SubscribeFilter =>
  filter.kind === "watching" ? { kind: "all" } : filter;

const sendableCloseCode = (code: number) =>
  code === 1000 ||
  (code >= 3000 && code <= 4999) ||
  (code >= 1001 && code <= 1014 && code !== 1005 && code !== 1006)
    ? code
    : 1011;

export const createEnvironmentSocketRelay = (
  subscribe: (handlers: RemoteSocketHandlers) => Promise<() => void>,
): EnvironmentSocketRelay => {
  let client: RelayClient | null = null;
  let ready = false;
  let needsResync = false;
  const pending: Array<{ readonly id: string; readonly filter: SubscribeFilter }> = [];
  let filter: SubscribeFilter = { kind: "all" };
  let unsubscribe: (() => void) | null = null;
  let subscriptionVersion = 0;
  let closed = false;

  const sendMessage = (message: RpcResponse | ServerWsMessage) => {
    const current = client;
    if (current === null) return;
    try {
      current.send(JSON.stringify(message));
    } catch {
      // The client socket closed between frames.
    }
  };

  const closeClient = (code: number, reason: string) => {
    const current = client;
    if (current === null) return;
    client = null;
    try {
      current.close(sendableCloseCode(code), reason.slice(0, 120));
    } catch {
      // The client socket is already gone.
    }
  };

  const stopSubscription = () => {
    const current = unsubscribe;
    unsubscribe = null;
    try {
      current?.();
    } catch {
      // The remote transport already released the subscriber.
    }
  };

  const acknowledge = (id: string, applied: SubscribeFilter) =>
    sendMessage({ kind: "response", id, ok: true, result: { filter: applied } });

  const subscribeWith = (nextFilter: SubscribeFilter) => {
    const version = ++subscriptionVersion;
    ready = false;
    pending.length = 0;
    stopSubscription();

    subscribe({
      filter: nextFilter,
      onStateChange: (state) => {
        if (closed || version !== subscriptionVersion || state.kind === "connected") return;
        needsResync ||= ready;
        ready = false;
      },
      onSubscribed: () => {
        if (closed || version !== subscriptionVersion || ready) return;
        ready = true;
        for (const { id, filter } of pending) acknowledge(id, filter);
        pending.length = 0;
        if (needsResync) sendMessage({ kind: "resync" });
        needsResync = false;
      },
      onEvent: (event) => {
        if (closed || version !== subscriptionVersion) return;
        if (matchesSubscribeFilter(filter, event)) sendMessage(event);
      },
    })
      .then((stop) => {
        if (closed || version !== subscriptionVersion) {
          try {
            stop();
          } catch {
            // The remote transport already released the subscriber.
          }
          return;
        }
        unsubscribe = stop;
      })
      .catch(() => {
        if (closed || version !== subscriptionVersion) return;
        closeClient(1011, "The linked environment is unavailable.");
      });
  };

  const handleText = (text: string) => {
    if (text.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }

    const ping = decodePing(parsed);
    if (ping._tag === "Some") {
      sendMessage({
        kind: "pong",
        id: ping.value.id,
        serverTime: new Date().toISOString(),
      });
      return;
    }

    const subscribeMessage = decodeSubscribe(parsed);
    if (subscribeMessage._tag === "Some") {
      const next = subscribeMessage.value.filter;
      const resubscribes = !sameFilter(remoteFilter(filter), remoteFilter(next));
      filter = next;
      if (resubscribes) subscribeWith(remoteFilter(next));
      if (ready) acknowledge(subscribeMessage.value.id, next);
      else if (pending.length < 128) pending.push(subscribeMessage.value);
      else closeClient(1013, "Too many pending subscriptions.");
      return;
    }

    sendMessage({
      kind: "error",
      code: "UNSUPPORTED",
      message: "This socket only supports ping and subscribe messages.",
    });
  };

  return {
    open: (socket) => {
      client = socket;
      closed = false;
      subscribeWith(remoteFilter(filter));
    },
    message: (data) => {
      if (closed) return;
      if (typeof data === "string") {
        handleText(data);
        return;
      }
      handleText(new TextDecoder().decode(data));
    },
    close: () => {
      closed = true;
      client = null;
      subscriptionVersion += 1;
      pending.length = 0;
      stopSubscription();
    },
  };
};
