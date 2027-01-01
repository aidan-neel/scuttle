import { RELAY_BODY_LIMIT, RELAY_FRAME_LIMIT, RelayFrame } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config.ts";
import { WEBHOOK_ROUTE_PREFIX } from "../services/schedule/webhook.ts";
import { normalizeCloudUrl } from "./cloudUrl.ts";
import { makeCredsSignal, type MachineCreds, readMachineCreds } from "./machineCreds.ts";

type RequestFrame = Extract<RelayFrame, { t: "http.req" }>;
type Reply = Extract<RelayFrame, { t: "http.res" }>;
type Send = (frame: RelayFrame) => void;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(RelayFrame));

/** Reads the token of the server behind the tunnel, which changes when that server restarts. */
type ReadToken = () => string | null;

const bearerHeaders = (readToken: ReadToken): Record<string, string> => {
  const token = readToken();
  return token === null ? {} : { Authorization: `Bearer ${token}` };
};

const localHeaders = (frame: RequestFrame, readToken: ReadToken) => {
  const headers = new Headers(frame.headers);
  for (const key of [
    "host",
    "connection",
    "upgrade",
    "authorization",
    "cookie",
    "transfer-encoding",
    "content-length",
    "proxy-authorization",
    "accept-encoding",
    "origin",
    "referer",
    "sec-fetch-site",
    "sec-fetch-mode",
    "sec-fetch-dest",
    "sec-fetch-user",
  ])
    headers.delete(key);

  // A webhook call comes from outside and proves itself with its own token.
  if (!frame.path.startsWith(`${WEBHOOK_ROUTE_PREFIX}/`))
    for (const [name, value] of Object.entries(bearerHeaders(readToken))) headers.set(name, value);

  return headers;
};

const readResponse = async (response: Response) => {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > RELAY_BODY_LIMIT) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks, total);
};

const forward = async (
  local: string,
  readToken: ReadToken,
  frame: RequestFrame,
  signal: AbortSignal,
): Promise<Reply> => {
  const { id, method, path } = frame;
  const error = (status: number, message: string): Reply => ({
    t: "http.res",
    id,
    status,
    headers: { "content-type": "application/json" },
    bodyBase64: Buffer.from(JSON.stringify({ error: message })).toString("base64"),
  });
  const url = URL.parse(local + path);
  if (!path.startsWith("/api/") || !url?.href.startsWith(`${local}/api/`))
    return error(403, "Only local API paths are allowed.");

  const timeout =
    /^\/api\/(?:threads|agents|git|providers|provider-auth|projects|updates|environments|attachments|workspace)(?:\/|\?|$)/.test(
      path,
    )
      ? 120_000
      : 60_000;
  try {
    const response = await fetch(url, {
      method,
      headers: localHeaders(frame, readToken),
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      ...(method !== "GET" && frame.bodyBase64
        ? { body: Buffer.from(frame.bodyBase64, "base64") }
        : {}),
    });
    const body = await readResponse(response);
    if (!body) return error(413, "The local response exceeds the relay limit.");

    const headers = new Headers(response.headers);
    for (const key of [
      "content-length",
      "content-encoding",
      "set-cookie",
      "connection",
      "transfer-encoding",
    ])
      headers.delete(key);

    return {
      t: "http.res",
      id,
      status: response.status,
      headers: Object.fromEntries(headers),
      ...(body.length ? { bodyBase64: body.toString("base64") } : {}),
    };
  } catch {
    return error(502, "The local Scuttle server did not respond.");
  }
};

const bridge = (base: string, readToken: ReadToken, send: Send) => {
  const clients = new Map<string, { socket: WebSocket; queue: string[]; bytes: number }>();
  const controller = new AbortController();
  let inFlight = 0;

  const open = (sid: string) => {
    if (clients.has(sid) || clients.size >= 64) {
      send({ t: "ws.close", sid, code: 1013 });
      return;
    }

    const socket = new WebSocket(`${base.replace(/^http/, "ws")}/ws`, {
      headers: bearerHeaders(readToken),
    });
    const queue: string[] = [];
    clients.set(sid, { socket, queue, bytes: 0 });
    socket.onopen = () => {
      for (const data of queue) socket.send(data);
      queue.length = 0;
    };
    socket.onmessage = ({ data }) => {
      if (typeof data === "string" && clients.get(sid)?.socket === socket)
        send({ t: "ws.msg", sid, data });
    };
    socket.onclose = ({ code, reason }) => {
      if (clients.get(sid)?.socket !== socket) return;
      clients.delete(sid);
      send({ t: "ws.close", sid, code, reason });
    };
    socket.onerror = () => socket.close();
  };

  const handle = (frame: RelayFrame) => {
    switch (frame.t) {
      case "ping":
        send({ t: "pong" });
        break;
      case "http.req": {
        if (inFlight >= 128) {
          send({ t: "http.res", id: frame.id, status: 503, headers: {} });
          return;
        }
        inFlight++;
        void forward(base, readToken, frame, controller.signal).then((reply) => {
          inFlight--;
          if (!controller.signal.aborted) send(reply);
        });
        break;
      }
      case "ws.open":
        open(frame.sid);
        break;
      case "ws.msg": {
        const client = clients.get(frame.sid);
        if (!client) return;
        if (client.socket.readyState === WebSocket.OPEN) {
          if (client.socket.bufferedAmount > RELAY_FRAME_LIMIT) client.socket.close();
          else client.socket.send(frame.data);
          return;
        }

        client.bytes += Buffer.byteLength(frame.data);
        if (client.bytes > RELAY_FRAME_LIMIT || client.queue.length >= 512) client.socket.close();
        else client.queue.push(frame.data);
        break;
      }
      case "ws.close": {
        const client = clients.get(frame.sid);
        clients.delete(frame.sid);
        const code = frame.code ?? 1000;
        const reason = frame.reason ?? "";
        const allowed = code === 1000 || (code >= 3000 && code <= 4999);
        client?.socket.close(allowed ? code : 1000, Buffer.byteLength(reason) <= 123 ? reason : "");
        break;
      }
    }
  };

  const close = () => {
    controller.abort();
    for (const client of clients.values()) client.socket.close();
    clients.clear();
  };

  return { handle, close };
};

export const startTunnel = (
  creds: MachineCreds,
  localUrl: string,
  readToken: ReadToken,
  random = Math.random,
) => {
  const server = normalizeCloudUrl(creds.server);
  const local = URL.parse(localUrl);
  if (
    !server ||
    !local ||
    !["http:", "https:"].includes(local.protocol) ||
    local.username ||
    local.password
  )
    return null;
  if (local.hostname === "0.0.0.0") local.hostname = "127.0.0.1";
  if (local.hostname === "[::]") local.hostname = "[::1]";
  const base = local.origin + local.pathname.replace(/\/+$/, "");
  const endpoint = `${server.replace(/^http/, "ws")}/v1/environments/${encodeURIComponent(creds.environmentId)}/tunnel`;
  let stopped = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disconnect: () => void;

  const retry = () => {
    if (stopped) return;
    const delay = Math.min(30000, 500 * 2 ** Math.min(6, attempt++)) * (0.8 + random() * 0.4);
    timer = setTimeout(connect, delay);
  };

  const connect = () => {
    if (stopped) return;
    const ws = new WebSocket(endpoint, {
      headers: { Authorization: `Bearer ${creds.machineToken}` },
    });
    const session = bridge(base, readToken, (frame) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount > RELAY_FRAME_LIMIT) return ws.close();
      ws.send(JSON.stringify(frame));
    });
    let watchdog = setTimeout(() => ws.close(), 15000);
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => ws.close(), 45000);
    };

    disconnect = () => {
      clearTimeout(watchdog);
      session.close();
      ws.close();
    };
    ws.onopen = () => {
      attempt = 0;
      alive();
    };
    ws.onmessage = ({ data }) => {
      if (stopped || typeof data !== "string" || data.length > RELAY_FRAME_LIMIT) return ws.close();
      const parsed = decode(data);
      if (parsed._tag === "None") return ws.close();
      alive();
      session.handle(parsed.value);
    };
    ws.onerror = () => ws.close();
    ws.onclose = ({ code }) => {
      clearTimeout(watchdog);
      session.close();
      if (code !== 4001 && code !== 1008) retry();
    };
  };

  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    disconnect();
  };
};

export const layer = (credsPath: string | null, signal = makeCredsSignal()) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      if (!credsPath) return;
      const config = yield* ServerConfig;
      const initialUrl = config.apiBaseUrlRef.url;
      let active: MachineCreds | null = null;
      let stop: (() => void) | null = null;

      const refresh = Effect.sync(() => {
        const local = config.apiBaseUrlRef.url;
        const creds = readMachineCreds(credsPath);
        if (
          active?.machineToken === creds?.machineToken &&
          active?.server === creds?.server &&
          active?.environmentId === creds?.environmentId
        )
          return;
        stop?.();
        active = creds;
        stop = creds ? startTunnel(creds, local, () => config.authToken) : null;
      });

      yield* Effect.addFinalizer(() => Effect.sync(() => stop?.()));
      yield* Effect.forkScoped(
        Effect.gen(function* () {
          while (config.port === 0 && config.apiBaseUrlRef.url === initialUrl)
            yield* Effect.sleep("50 millis");
          yield* signal.watch(refresh.pipe(Effect.as(5)));
        }),
      );
    }),
  );
