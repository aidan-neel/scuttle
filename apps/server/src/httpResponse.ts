export const GZIP_THRESHOLD_BYTES = 4096;

const appendVaryHeader = (headers: Headers, token: string): void => {
  const existing = headers.get("Vary");
  if (!existing) {
    headers.set("Vary", token);
    return;
  }
  const needle = token.toLowerCase();
  if (!existing.split(",").some((part) => part.trim().toLowerCase() === needle)) {
    headers.set("Vary", `${existing}, ${token}`);
  }
};

export const isAllowedLocalOrigin = (origin: string | null): origin is string => {
  if (origin === null) return false;
  return (
    origin.startsWith("views://") ||
    origin.startsWith("http://127.0.0.1:") ||
    origin.startsWith("http://localhost:")
  );
};

export const withCors = (response: Response, origin: string | null): Response => {
  if (!isAllowedLocalOrigin(origin)) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  appendVaryHeader(headers, "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

const isLoopbackHost = (hostname: string): boolean =>
  hostname === "127.0.0.1" ||
  hostname === "localhost" ||
  hostname === "::1" ||
  hostname === "[::1]";

export const acceptsGzip = (header: string | null): boolean => {
  if (!header) return false;
  for (const rawPart of header.split(",")) {
    const [encodingPart, ...params] = rawPart.trim().toLowerCase().split(";");
    if (encodingPart?.trim() !== "gzip") continue;
    for (const param of params) {
      const match = /^q\s*=\s*(.+)$/.exec(param.trim());
      if (match !== null) {
        const q = Number(match[1]);
        return Number.isFinite(q) && q > 0;
      }
    }
    return true;
  }
  return false;
};

/** Whether this request would get gzipped JSON, matching `maybeCompressJsonResponse` exactly. */
export const wantsGzipJsonResponse = (request: Request, url: URL): boolean =>
  !isLoopbackHost(url.hostname) && acceptsGzip(request.headers.get("accept-encoding"));

export const maybeCompressJsonResponse = async (
  request: Request,
  url: URL,
  response: Response,
): Promise<Response> => {
  if (
    isLoopbackHost(url.hostname) ||
    response.status !== 200 ||
    response.headers.has("Content-Encoding")
  ) {
    return response;
  }
  const contentType = response.headers.get("content-type");
  if (!contentType || !contentType.toLowerCase().includes("application/json")) {
    return response;
  }
  if (!acceptsGzip(request.headers.get("accept-encoding"))) {
    return response;
  }
  const raw = new Uint8Array(await response.arrayBuffer());
  if (raw.byteLength <= GZIP_THRESHOLD_BYTES) {
    return new Response(raw, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }
  const compressed = Bun.gzipSync(raw, { level: 1 });
  const headers = new Headers(response.headers);
  headers.set("Content-Encoding", "gzip");
  headers.delete("Content-Length");
  appendVaryHeader(headers, "Accept-Encoding");
  return new Response(compressed, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
