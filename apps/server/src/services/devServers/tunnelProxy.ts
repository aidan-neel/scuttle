export class TunnelProxyError extends Error {
  constructor(
    readonly reason: "invalid" | "connect",
    readonly detail: string,
  ) {
    super(detail);
  }
}

const STRIPPED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const STRIPPED_RESPONSE_HEADERS = [
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
];

/** Forwards one request to 127.0.0.1:`localPort` only; the target never comes from the request. */
export const forwardToLoopback = async (
  localPort: number,
  request: Request,
  path: string,
): Promise<Response> => {
  if (!path.startsWith("/") || /[\r\n\0]/.test(path)) {
    throw new TunnelProxyError("invalid", "The proxy path must start with /.");
  }

  const target = new URL(`http://127.0.0.1:${localPort}${path}${new URL(request.url).search}`);
  if (target.hostname !== "127.0.0.1" || target.port !== String(localPort)) {
    throw new TunnelProxyError("invalid", "The proxy path is not a plain path.");
  }

  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (!STRIPPED_REQUEST_HEADERS.has(name.toLowerCase())) headers.set(name, value);
  }
  headers.set("host", `127.0.0.1:${localPort}`);

  const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== null;
  const upstream = await fetch(target, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: "manual",
    signal: request.signal,
    ...(hasBody ? { duplex: "half" } : {}),
  }).catch((cause: unknown) => {
    throw new TunnelProxyError(
      "connect",
      `Nothing answered on the tunnel's local port ${localPort}: ${cause instanceof Error ? cause.message : "request failed"}.`,
    );
  });

  const responseHeaders = new Headers(upstream.headers);
  for (const name of STRIPPED_RESPONSE_HEADERS) responseHeaders.delete(name);

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
};
