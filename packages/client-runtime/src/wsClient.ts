import {
  ApprovalUpdatedEvent,
  type ServerPushEvent,
  ServerWsMessage,
  type SubscribeFilter,
  ThreadDeletedEvent,
  ThreadLiveEvent,
  ThreadUpsertedEvent,
  TurnActivityEvent,
  TurnDeltaEvent,
  TurnUpsertedEvent,
} from "@scuttle/contracts";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { resolveWebSocketUrl } from "./connection.ts";

type PushDecoder = (input: unknown) => ServerPushEvent | null;

const lazyPushDecoder = <A extends ServerPushEvent>(
  schema: Schema.ConstraintDecoder<A, never>,
): PushDecoder => {
  let decoder: ((input: unknown) => Option.Option<A>) | undefined;
  return (input: unknown) => {
    decoder ??= Schema.decodeUnknownOption(schema);
    const decoded = decoder(input);
    return decoded._tag === "Some" ? decoded.value : null;
  };
};

const KIND_DECODERS: ReadonlyMap<string, PushDecoder> = new Map<string, PushDecoder>([
  ["turn.delta", lazyPushDecoder(TurnDeltaEvent)],
  ["turn.activity", lazyPushDecoder(TurnActivityEvent)],
  ["turn.upserted", lazyPushDecoder(TurnUpsertedEvent)],
  ["thread.upserted", lazyPushDecoder(ThreadUpsertedEvent)],
  ["thread.live", lazyPushDecoder(ThreadLiveEvent)],
  ["thread.deleted", lazyPushDecoder(ThreadDeletedEvent)],
  ["approval.updated", lazyPushDecoder(ApprovalUpdatedEvent)],
]);

const lazyDecodeOption = <A>(schema: Schema.ConstraintDecoder<A, never>) => {
  let decoder: ((input: unknown) => Option.Option<A>) | undefined;
  return (input: unknown) => {
    decoder ??= Schema.decodeUnknownOption(schema);
    return decoder(input);
  };
};

const decodeWsMessage = lazyDecodeOption(ServerWsMessage);

const readKind = (value: unknown): string | null => {
  if (typeof value !== "object" || value === null || !("kind" in value)) return null;
  return typeof value.kind === "string" ? value.kind : null;
};

interface WsOpenInfo {
  readonly isReconnect: boolean;
}

export interface WsSupervisorOptions {
  readonly wsUrl?: string;
  readonly resolveWsUrl?: () => string | Promise<string>;
  readonly baseUrl?: string | undefined;
  readonly subscribeFilter?: SubscribeFilter | undefined;
  readonly onEvent?: (event: ServerPushEvent) => void;
  readonly onEvents?: (events: ReadonlyArray<ServerPushEvent>) => void;
  readonly onOpen?: (info: WsOpenInfo) => void;
  readonly onClose?: () => void;
}

export interface WsSupervisorHandle {
  readonly flush: () => void;
  readonly close: () => void;
}

const isPushEvent = (message: ServerWsMessage): message is ServerPushEvent =>
  message.kind !== "pong" && message.kind !== "health" && message.kind !== "error";

export const decodeServerPushEvent = (parsed: unknown): ServerPushEvent | null => {
  const kind = readKind(parsed);
  const kindDecoder = kind === null ? undefined : KIND_DECODERS.get(kind);
  if (kindDecoder !== undefined) return kindDecoder(parsed);

  const decoded = decodeWsMessage(parsed);
  return decoded._tag === "Some" && isPushEvent(decoded.value) ? decoded.value : null;
};

type ScheduledFlush =
  | {
      readonly kind: "raf";
      readonly id: number;
      readonly safetyTimer: ReturnType<typeof setTimeout>;
    }
  | { readonly kind: "timeout"; readonly timer: ReturnType<typeof setTimeout> };

export const createWsSupervisor = (options: WsSupervisorOptions): WsSupervisorHandle => {
  let disposed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let attempt = 0;
  let hasOpenedBefore = false;
  let pendingEvents: Array<ServerPushEvent> = [];
  let scheduledFlush: ScheduledFlush | null = null;

  const cancelScheduledFlush = () => {
    if (scheduledFlush === null) return;
    if (scheduledFlush.kind === "raf") {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(scheduledFlush.id);
      }
      clearTimeout(scheduledFlush.safetyTimer);
    } else {
      clearTimeout(scheduledFlush.timer);
    }
    scheduledFlush = null;
  };

  const flush = () => {
    cancelScheduledFlush();
    if (disposed || pendingEvents.length === 0) {
      pendingEvents = [];
      return;
    }
    const batch = pendingEvents;
    pendingEvents = [];
    options.onEvents?.(batch);
  };

  const enqueueEvent = (event: ServerPushEvent) => {
    pendingEvents.push(event);
    const isHidden = typeof document !== "undefined" && document.hidden;
    if (
      pendingEvents.length >= 500 ||
      (isHidden && event.kind !== "turn.delta" && event.kind !== "turn.activity")
    ) {
      flush();
      return;
    }
    if (scheduledFlush !== null) return;
    if (!isHidden && typeof requestAnimationFrame === "function") {
      const id = requestAnimationFrame(() => flush());
      const safetyTimer = setTimeout(() => flush(), 100);
      scheduledFlush = { kind: "raf", id, safetyTimer };
    } else {
      const timer = setTimeout(() => flush(), isHidden ? 750 : 50);
      scheduledFlush = { kind: "timeout", timer };
    }
  };

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const reconnect = () => {
    options.onClose?.();
    if (disposed) return;
    attempt += 1;
    const delayMs = Math.min(8_000, 400 * 2 ** Math.min(attempt - 1, 4));
    reconnectTimer = setTimeout(connect, delayMs);
  };

  const connect = async () => {
    if (disposed) return;
    clearTimers();
    let ws: WebSocket;
    try {
      const url = options.resolveWsUrl
        ? await options.resolveWsUrl()
        : (options.wsUrl ?? resolveWebSocketUrl(options.baseUrl));
      if (disposed) return;
      ws = new WebSocket(url);
    } catch {
      if (!disposed) reconnect();
      return;
    }

    socket = ws;

    ws.addEventListener("open", () => {
      if (disposed) {
        ws.close();
        return;
      }
      attempt = 0;
      const isReconnect = hasOpenedBefore;
      hasOpenedBefore = true;
      if (options.subscribeFilter !== undefined) {
        ws.send(
          JSON.stringify({
            kind: "subscribe",
            id: crypto.randomUUID(),
            filter: options.subscribeFilter,
          }),
        );
      }
      options.onOpen?.({ isReconnect });
      pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ kind: "ping", id: crypto.randomUUID() }));
        }
      }, 25_000);
    });

    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        return;
      }
      const pushEvent = decodeServerPushEvent(parsed);
      if (pushEvent === null) return;
      options.onEvent?.(pushEvent);
      if (options.onEvents !== undefined) {
        enqueueEvent(pushEvent);
      }
    });

    ws.addEventListener("close", () => {
      cancelScheduledFlush();
      flush();
      clearTimers();
      if (socket === ws) {
        socket = null;
      }
      reconnect();
    });

    ws.addEventListener("error", () => {
      ws.close();
    });
  };

  const visibilityChanged = () => {
    if (!document.hidden) flush();
  };
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", visibilityChanged);
  connect();

  return {
    flush,
    close: () => {
      disposed = true;
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", visibilityChanged);
      cancelScheduledFlush();
      pendingEvents = [];
      clearTimers();
      if (socket !== null) {
        socket.close();
        socket = null;
      }
    },
  };
};
