import { type EnvironmentId, SubscribeFilter } from "@scuttle/contracts";
import type { ServerWebSocket } from "bun";
import * as Schema from "effect/Schema";
import { decodeEnvironmentId } from "./environmentProxy.ts";
import { jsonError } from "./httpHelpers.ts";
import type { RemoteSocketHandlers } from "./services/environment/remote/remoteSocket.ts";
import { isTrustedOrigin } from "./trustedOrigin.ts";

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

export interface EnvironmentSocketRelay {
  readonly open: (socket: ServerWebSocket<unknown>) => void;
  readonly message: (data: string | Uint8Array) => void;
  readonly close: () => void;
}

const sameFilter = (left: SubscribeFilter, right: SubscribeFilter): boolean => {
  if (left.kind === "all" || right.kind === "all") return left.kind === right.kind;
  if (left.threadIds.length !== right.threadIds.length) return false;
  const ids = new Set(left.threadIds);
  return right.threadIds.every((id) => ids.has(id));
};

const sendableCloseCode = (code: number) =>
  code === 1000 ||
  (code >= 3000 && code <= 4999) ||
  (code >= 1001 && code <= 1014 && code !== 1005 && code !== 1006)
    ? code
    : 1011;

export const createEnvironmentSocketRelay = (
  subscribe: (handlers: RemoteSocketHandlers) => Promise<() => void>,
): EnvironmentSocketRelay => {
  let client: ServerWebSocket<unknown> | null = null;
  let filter: SubscribeFilter = { kind: "all" };
  let unsubscribe: (() => void) | null = null;
  let subscriptionVersion = 0;
  let closed = false;

  const sendMessage = (message: object) => {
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

  const subscribeWith = (nextFilter: SubscribeFilter) => {
    const version = ++subscriptionVersion;
    stopSubscription();

    subscribe({
      filter: nextFilter,
      onEvent: (event) => {
        if (closed || version !== subscriptionVersion) return;
        sendMessage(event);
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
      if (!sameFilter(filter, next)) {
        filter = next;
        subscribeWith(filter);
      }
      sendMessage({
        kind: "response",
        id: subscribeMessage.value.id,
        ok: true,
        result: { filter: next },
      });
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
      subscribeWith(filter);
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
      stopSubscription();
    },
  };
};
