import { EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { jsonError } from "./httpHelpers.ts";
import {
  EnvironmentTransport,
  type RemoteRequestInit,
  type RemoteTransportError,
} from "./services/environment/remote/EnvironmentTransport.ts";
import { DEFAULT_REMOTE_REQUEST_TIMEOUT_MS } from "./services/environment/remote/transportRace.ts";
import { isTrustedOrigin } from "./trustedOrigin.ts";

const LONG_PROXY_TIMEOUT_MS = 120_000;
const LONG_PROXY_PREFIXES = [
  "/api/threads",
  "/api/agents",
  "/api/git",
  "/api/updates",
  "/api/providers",
  "/api/provider-auth",
  "/api/projects/resolve",
  "/api/environments",
  "/api/attachments",
];

const proxyTimeoutMs = (path: string): number =>
  LONG_PROXY_PREFIXES.some((prefix) => path.startsWith(prefix))
    ? LONG_PROXY_TIMEOUT_MS
    : DEFAULT_REMOTE_REQUEST_TIMEOUT_MS;

const PROXY_PATH = /^\/api\/environments\/([^/]+)\/proxy(\/.*)?$/;
const ALLOWED_FIRST_SEGMENTS = new Set([
  "health",
  "workspace",
  "projects",
  "threads",
  "agents",
  "delegations",
  "providers",
  "provider-auth",
  "worktree-settings",
  "git",
  "github-issues",
  "pr-watches",
  "pr-links",
  "pull-requests",
  "schedules",
  "secrets",
  "design",
  "preview",
  "devices",
  "dev-servers",
  "tunnels",
  "skills",
  "skill-settings",
  "skill-sources",
  "skills-hub",
  "model-tiers",
  "performance",
  "usage",
  "system",
  "fs",
  "attachments",
  "local-images",
  "capabilities",
  "mcp-servers",
  "speech",
  "issues",
]);
const DENIED_FIRST_SEGMENTS = new Set(["environments", "cloud", "updates", "hooks"]);
const FORBIDDEN_REQUEST_HEADERS = new Set([
  "cookie",
  "authorization",
  "proxy-authorization",
  "host",
  "origin",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "transfer-encoding",
  "content-length",
  "upgrade",
  "te",
  "trailer",
]);
const FORBIDDEN_RESPONSE_HEADERS = new Set([
  "set-cookie",
  "cookie",
  "authorization",
  "proxy-authorization",
  "host",
  "origin",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "content-encoding",
  "upgrade",
  "te",
  "trailer",
]);
const UNSAFE_PATH = /[\\?#\p{Cc}]/u;
const ENCODED_PATH_ESCAPE = /%(?:2f|5c|3f|23|00)/i;

type ProxyRoute =
  | { readonly kind: "none" }
  | { readonly kind: "reject"; readonly status: number; readonly message: string }
  | {
      readonly kind: "ok";
      readonly environmentId: EnvironmentId;
      readonly path: string;
      readonly search: string;
    };

const rawPathOf = (requestUrl: string): string => {
  const schemeEnd = requestUrl.indexOf("://");
  const pathStart =
    schemeEnd === -1 ? requestUrl.indexOf("/") : requestUrl.indexOf("/", schemeEnd + 3);
  if (pathStart === -1) return "/";
  const raw = requestUrl.slice(pathStart);
  const query = raw.indexOf("?");
  const hash = raw.indexOf("#");
  const end = Math.min(query === -1 ? raw.length : query, hash === -1 ? raw.length : hash);
  return raw.slice(0, end);
};

export const decodeEnvironmentId = (raw: string): EnvironmentId | null => {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (
    decoded.length === 0 ||
    decoded.length > 64 ||
    decoded === "." ||
    decoded === ".." ||
    UNSAFE_PATH.test(decoded) ||
    decoded.includes("%")
  ) {
    return null;
  }
  return EnvironmentId.make(decoded);
};

const reject = (status: number, message: string): ProxyRoute => ({
  kind: "reject",
  status,
  message,
});

const parseProxyPath = (rawSuffix: string): { readonly path: string } | ProxyRoute => {
  if (!rawSuffix.startsWith("/api/")) {
    return reject(403, "Only remote API paths are allowed.");
  }
  if (rawSuffix.length > 16_384) return reject(400, "The proxy path is too long.");
  if (UNSAFE_PATH.test(rawSuffix) || ENCODED_PATH_ESCAPE.test(rawSuffix)) {
    return reject(400, "The proxy path is not safe.");
  }

  const segments: Array<string> = [];
  const rawSegments = rawSuffix.split("/").slice(1);
  for (let index = 0; index < rawSegments.length; index += 1) {
    const rawSegment = rawSegments[index] ?? "";
    if (rawSegment.length === 0) {
      if (index === rawSegments.length - 1 && segments.length > 0) continue;
      return reject(400, "The proxy path is not normalized.");
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      return reject(400, "The proxy path is not valid percent encoding.");
    }
    if (
      decoded === "." ||
      decoded === ".." ||
      decoded.length === 0 ||
      UNSAFE_PATH.test(decoded) ||
      decoded.includes("%")
    ) {
      return reject(400, "The proxy path is not normalized.");
    }
    segments.push(decoded);
  }

  const first = segments[1];
  if (first === undefined) return reject(403, "Only remote API paths are allowed.");
  if (DENIED_FIRST_SEGMENTS.has(first) || !ALLOWED_FIRST_SEGMENTS.has(first)) {
    return reject(403, "This remote API path is not allowed.");
  }
  return { path: `/${segments.map((segment) => encodeURIComponent(segment)).join("/")}` };
};

const parseProxyRoute = (request: Request, url: URL): ProxyRoute => {
  const match = PROXY_PATH.exec(rawPathOf(request.url));
  if (match === null) return { kind: "none" };

  const rawId = match[1] ?? "";
  const environmentId = decodeEnvironmentId(rawId);
  if (environmentId === null) return reject(400, "The environment id is not valid.");

  const rawSuffix = match[2] ?? "";
  const parsed = parseProxyPath(rawSuffix);
  if (!("path" in parsed)) return parsed;

  return { kind: "ok", environmentId, path: parsed.path, search: url.search };
};

const transportMethod = (method: string): RemoteRequestInit["method"] | null => {
  switch (method) {
    case "GET":
      return "GET";
    case "POST":
      return "POST";
    case "PUT":
      return "PUT";
    case "PATCH":
      return "PATCH";
    case "DELETE":
      return "DELETE";
    default:
      return null;
  }
};

/** Only JSON is safe to read as text: decoding an upload as UTF-8 corrupts its bytes. */
const readProxyBody = async (request: Request): Promise<string | Uint8Array<ArrayBuffer>> =>
  /^application\/(?:[\w.-]+\+)?json\b/i.test(request.headers.get("content-type") ?? "")
    ? request.text()
    : new Uint8Array(await request.arrayBuffer());

const requestHeaders = (incoming: Headers): Headers => {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    const lower = name.toLowerCase();
    if (FORBIDDEN_REQUEST_HEADERS.has(lower) || /^(?:access-control|sec-fetch)-/.test(lower))
      continue;
    headers.set(name, value);
  }
  return headers;
};

const responseHeaders = (incoming: Headers): Headers => {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    const lower = name.toLowerCase();
    if (FORBIDDEN_RESPONSE_HEADERS.has(lower) || lower.startsWith("access-control-")) continue;
    headers.set(name, value);
  }
  headers.set("x-content-type-options", "nosniff");
  headers.set("cache-control", "no-store");
  headers.set("content-security-policy", "sandbox; default-src 'none'");
  return headers;
};

const statusForTransportError = (error: RemoteTransportError): number => {
  switch (error.reason) {
    case "signed-out":
      return 401;
    case "not-linked":
      return 404;
    case "offline":
      return 503;
    case "timeout":
      return 504;
    case "too-large":
      return 413;
    case "outdated":
      return 502;
    case "rejected":
      return error.status === 502 ? 502 : 400;
  }
};

const transportErrorResponse = (error: RemoteTransportError): Response =>
  jsonError(error.detail, statusForTransportError(error));

const buildResponse = (status: number, headers: Headers, body: Buffer): Response => {
  const nullBody = status === 204 || status === 304 || (status >= 100 && status < 200);
  return new Response(nullBody ? null : new Uint8Array(body), {
    status,
    headers: responseHeaders(headers),
  });
};

export const handleEnvironmentProxyRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, EnvironmentTransport> =>
  Effect.gen(function* () {
    const route = parseProxyRoute(request, url);
    if (route.kind === "none") return null;

    if (!isTrustedOrigin(request.headers.get("origin"), url)) {
      return jsonError("Only Scuttle can proxy linked environments.", 403);
    }
    if (route.kind === "reject") return jsonError(route.message, route.status);

    if (route.path === "/api/fs/list" && url.searchParams.has("environmentId"))
      return jsonError("Cannot browse through another machine.", 403);

    const rawMethod = request.method.toUpperCase();
    if (rawMethod === "OPTIONS") return new Response(null, { status: 204 });

    const method = transportMethod(rawMethod);
    if (method === null) return jsonError("Method not allowed.", 405);

    const hasBody = rawMethod !== "GET" && rawMethod !== "OPTIONS" && request.body !== null;
    const body = hasBody
      ? yield* Effect.tryPromise({
          try: () => readProxyBody(request),
          catch: () => new Error("The request body could not be read."),
        }).pipe(Effect.catch(() => Effect.succeed(null)))
      : undefined;
    if (body === null) return jsonError("The request body could not be read.", 400);

    const transport = yield* EnvironmentTransport;
    const upstream = yield* transport
      .request(route.environmentId, {
        method,
        path: `${route.path}${route.search}`,
        headers: requestHeaders(request.headers),
        timeoutMs: proxyTimeoutMs(route.path),
        // The app also reads on its own, such as after it reconnects, so a read never wakes a host.
        ...(method === "GET" ? { sshUse: "reuse" as const } : {}),
        ...(body === undefined ? {} : { body }),
      })
      .pipe(
        Effect.map((response) => ({ ok: true as const, response })),
        Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
      );

    if (!upstream.ok) return transportErrorResponse(upstream.error);
    return buildResponse(
      upstream.response.status,
      upstream.response.headers,
      upstream.response.body,
    );
  });
