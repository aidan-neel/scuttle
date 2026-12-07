import { DEVICE_HUB_ROUTE_PREFIX } from "@scuttle/contracts";
import type { ServerWebSocket } from "bun";

const HELPER_ID = "[A-Za-z0-9_-][A-Za-z0-9._-]*";

const READ_PATHS: ReadonlyArray<RegExp> = [
  /^\/api\/devices$/,
  /^\/vendor\/serve-sim\/api$/,
  /^\/vendor\/serve-sim\/api\/screenshot$/,
  new RegExp(
    `^/vendor/serve-sim/helper/${HELPER_ID}/(stream\\.mjpeg|stream\\.avcc|config|health|ax|foreground)$`,
  ),
  /^\/vendor\/serve-sim\/appstate$/,
  /^\/vendor\/serve-emu\/api$/,
  /^\/vendor\/serve-emu\/api\/(devices|screenshot|stream-mode|stream-settings|accessibility|fold)$/,
  /^\/vendor\/serve-emu\/health$/,
];

const WRITE_PATHS: ReadonlyArray<RegExp> = [
  /^\/vendor\/serve-sim\/api\/screenshot$/,
  new RegExp(`^/vendor/serve-sim/helper/${HELPER_ID}/webrtc/(offer|close)$`),
  /^\/vendor\/serve-emu\/webrtc\/(offer|close)$/,
  /^\/vendor\/serve-emu\/api\/(screenshot|stream-mode|stream-settings|fold)$/,
];

const SOCKET_PATHS: ReadonlyArray<RegExp> = [
  /^\/api\/devices\/ws$/,
  /^\/vendor\/serve-sim\/helper\/ws$/,
  /^\/vendor\/serve-emu\/ws$/,
];

const DROPPED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "upgrade",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
  "sec-websocket-protocol",
  "cookie",
  "authorization",
  "proxy-authorization",
  "content-length",
  "accept-encoding",
  "origin",
  "referer",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
]);

const DROPPED_RESPONSE_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "set-cookie",
  "clear-site-data",
]);

export type HubRouteDecision = "allowed" | "not_found" | "method_not_allowed";

export interface HubUpstream {
  readonly origin: string;
  readonly token: string;
}

const matches = (paths: ReadonlyArray<RegExp>, hubPath: string) =>
  paths.some((pattern) => pattern.test(hubPath));

export const hubPathOf = (pathname: string) =>
  pathname.startsWith(`${DEVICE_HUB_ROUTE_PREFIX}/`)
    ? pathname.slice(DEVICE_HUB_ROUTE_PREFIX.length)
    : null;

export const isWebSocketUpgrade = (request: Request) =>
  request.headers.get("upgrade")?.toLowerCase() === "websocket";

/** Only the allow-listed serve-sim and serve-emu endpoints pass; everything else stays on loopback. */
export const checkHubRoute = (
  method: string,
  hubPath: string,
  upgrade: boolean,
): HubRouteDecision => {
  if (upgrade) return method === "GET" && matches(SOCKET_PATHS, hubPath) ? "allowed" : "not_found";
  const readable = matches(READ_PATHS, hubPath);
  const writable = matches(WRITE_PATHS, hubPath);
  if (method === "GET" || method === "HEAD") {
    return readable ? "allowed" : writable ? "method_not_allowed" : "not_found";
  }
  if (method === "POST" || method === "PUT") {
    return writable ? "allowed" : readable ? "method_not_allowed" : "not_found";
  }

  return readable || writable ? "method_not_allowed" : "not_found";
};

export const upstreamUrl = (upstream: HubUpstream, hubPath: string, search: URLSearchParams) => {
  const forwarded = new URLSearchParams(search);
  forwarded.delete("hostId");
  const query = forwarded.size > 0 ? `?${forwarded.toString()}` : "";

  return `${upstream.origin}${hubPath}${query}`;
};

export const forwardRequestHeaders = (incoming: Headers, upstream: HubUpstream): Headers => {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (!DROPPED_REQUEST_HEADERS.has(name.toLowerCase())) headers.set(name, value);
  }
  headers.set("authorization", `Bearer ${upstream.token}`);
  headers.set("origin", upstream.origin);

  return headers;
};

export const proxyResponseHeaders = (incoming: Headers): Headers => {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (!DROPPED_RESPONSE_HEADERS.has(name.toLowerCase())) headers.append(name, value);
  }
  headers.set("cache-control", "no-store, no-transform");
  headers.set("x-content-type-options", "nosniff");
  headers.set("content-security-policy", "default-src 'none'; sandbox");

  return headers;
};

const plain = (status: number, text: string) =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

export const hubRouteRejection = (decision: Exclude<HubRouteDecision, "allowed">) =>
  decision === "not_found" ? plain(404, "Not Found") : plain(405, "Method Not Allowed");

export const proxyHubHttp = async (
  request: Request,
  upstream: HubUpstream,
  hubPath: string,
  search: URLSearchParams,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> => {
  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  let response: Response;
  try {
    response = await fetchImpl(upstreamUrl(upstream, hubPath, search), {
      method,
      headers: forwardRequestHeaders(request.headers, upstream),
      redirect: "manual",
      signal: request.signal,
      ...(hasBody ? { body: request.body, duplex: "half" } : {}),
    });
  } catch {
    return plain(502, "The device hub is not reachable. Restart devices in Settings → Devices.");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: proxyResponseHeaders(response.headers),
  });
};

export const requestedProtocols = (request: Request) =>
  (request.headers.get("sec-websocket-protocol") ?? "")
    .split(",")
    .map((protocol) => protocol.trim())
    .filter((protocol) => protocol.length > 0);

const MAX_PENDING_FRAMES = 512;

type Frame = string | Uint8Array<ArrayBuffer>;

type HeaderedWebSocketConstructor = new (url: string, options: Bun.WebSocketOptions) => WebSocket;

const acceptsHeaders = (value: unknown): value is HeaderedWebSocketConstructor =>
  typeof value === "function";

const openHeaderedSocket = (url: string, options: Bun.WebSocketOptions): WebSocket => {
  if (!acceptsHeaders(WebSocket)) throw new Error("This runtime has no WebSocket constructor.");
  return new WebSocket(url, options);
};

const toFrame = (data: string | Uint8Array): Frame =>
  typeof data === "string" ? data : new Uint8Array(data);

export interface HubSocketRelay {
  readonly open: (client: ServerWebSocket<unknown>) => void;
  readonly message: (data: string | Uint8Array) => void;
  readonly close: () => void;
}

const sendableCloseCode = (code: number) =>
  code === 1000 ||
  (code >= 3000 && code <= 4999) ||
  (code >= 1001 && code <= 1014 && code !== 1005 && code !== 1006)
    ? code
    : 1011;

export const createHubSocketRelay = (
  url: string,
  headers: Headers,
  protocols: ReadonlyArray<string>,
): HubSocketRelay => {
  const pending: Array<Frame> = [];
  let upstream: WebSocket | null = null;
  let client: ServerWebSocket<unknown> | null = null;
  let closed = false;

  const closeClient = (code: number, reason: string) => {
    if (client === null) return;
    const current = client;
    client = null;
    current.close(sendableCloseCode(code), reason.slice(0, 120));
  };

  return {
    open: (socket) => {
      client = socket;
      const ws = openHeaderedSocket(url, {
        headers: Object.fromEntries(headers),
        ...(protocols.length > 0 ? { protocols: [...protocols] } : {}),
      });
      ws.binaryType = "arraybuffer";
      upstream = ws;
      ws.addEventListener("open", () => {
        for (const frame of pending.splice(0)) ws.send(frame);
      });
      ws.addEventListener("message", (event) => {
        const data: unknown = event.data;
        if (typeof data === "string") client?.send(data);
        else if (data instanceof ArrayBuffer) client?.send(new Uint8Array(data));
      });
      ws.addEventListener("close", (event) => closeClient(event.code, event.reason));
      ws.addEventListener("error", () => closeClient(1011, "Device hub socket failed"));
    },
    message: (data) => {
      if (closed) return;
      const frame = toFrame(data);
      if (upstream?.readyState === WebSocket.OPEN) {
        upstream.send(frame);
        return;
      }
      if (pending.length >= MAX_PENDING_FRAMES) {
        closeClient(1013, "Device hub is not ready");
        return;
      }
      pending.push(frame);
    },
    close: () => {
      closed = true;
      client = null;
      pending.length = 0;
      if (upstream !== null && upstream.readyState <= WebSocket.OPEN) upstream.close(1000);
    },
  };
};
