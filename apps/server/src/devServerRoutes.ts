import { OpenTunnelRequest, StartDevServerRequest } from "@scuttle/contracts";
import { DevServerId, ProjectId, TunnelId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { jsonError, makeResponders, matchRoute, readAndDecode } from "./httpHelpers.ts";
import { DevServerError, DevServerService } from "./services/devServers/DevServerService.ts";
import { TunnelError, TunnelService } from "./services/devServers/TunnelService.ts";

const DEFAULT_LOG_TAIL = 200;
const MAX_LOG_TAIL = 500;

const decodeProjectId = Schema.decodeUnknownOption(ProjectId);

const DEV_SERVER_STATUS: Record<DevServerError["reason"], number> = {
  invalid: 400,
  "not-found": 404,
  limit: 429,
  spawn: 500,
};

const TUNNEL_STATUS: Record<TunnelError["reason"], number> = {
  invalid: 400,
  "not-found": 404,
  forbidden: 403,
  environment: 409,
  connect: 502,
};

const statusOf = (error: { readonly message: string }): number => {
  if (error instanceof DevServerError) return DEV_SERVER_STATUS[error.reason];
  if (error instanceof TunnelError) return TUNNEL_STATUS[error.reason];
  return 400;
};

const toErrorResponse = (error: { readonly message: string }): Response =>
  jsonError(error.message, statusOf(error));

const { respond, respondEmpty } = makeResponders(toErrorResponse);

const respondReusable = <E extends { readonly message: string }, R>(
  effect: Effect.Effect<{ readonly reused: boolean }, E, R>,
) =>
  effect.pipe(
    Effect.map((body) => Response.json(body, { status: body.reused ? 200 : 201 })),
    Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
  );

const parseTail = (raw: string | null): number | null => {
  if (raw === null) return DEFAULT_LOG_TAIL;
  if (!/^\d+$/.test(raw)) return null;
  const tail = Number(raw);
  return tail >= 1 && tail <= MAX_LOG_TAIL ? tail : null;
};

const PROXY_ROUTE = /^\/api\/tunnels\/([^/]+)\/proxy(?:\/(.*))?$/;

const proxyTunnel = (request: Request, url: URL, tunnels: TunnelService["Service"]) => {
  const match = PROXY_ROUTE.exec(url.pathname);
  if (match === null) return null;

  const [, rawId = "", rest] = match;
  if (rest === undefined) {
    const location = `${url.pathname}/${url.search}`;
    return Effect.succeed(new Response(null, { status: 308, headers: { Location: location } }));
  }

  return tunnels
    .proxy(TunnelId.make(decodeURIComponent(rawId)), request, `/${rest}`)
    .pipe(Effect.catch((error) => Effect.succeed(toErrorResponse(error))));
};

export const handleDevServerApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, DevServerService | TunnelService> =>
  Effect.gen(function* () {
    const pathname = url.pathname;
    const isDevServers =
      pathname === "/api/dev-servers" || pathname.startsWith("/api/dev-servers/");
    const isTunnels = pathname === "/api/tunnels" || pathname.startsWith("/api/tunnels/");
    if (!isDevServers && !isTunnels) return null;

    const method = request.method.toUpperCase();

    if (isTunnels) {
      const tunnels = yield* TunnelService;
      const proxied = proxyTunnel(request, url, tunnels);
      if (proxied !== null) return yield* proxied;

      if (pathname === "/api/tunnels" && method === "GET") {
        return Response.json(yield* tunnels.list());
      }
      if (pathname === "/api/tunnels/open" && method === "POST") {
        return yield* respondReusable(
          readAndDecode(request, OpenTunnelRequest).pipe(Effect.flatMap(tunnels.open)),
        );
      }
      const close = matchRoute(pathname, /^\/api\/tunnels\/([^/]+)\/close$/);
      if (close !== null && method === "POST") {
        return yield* respondEmpty(tunnels.close(TunnelId.make(close[0] ?? "")));
      }
      return null;
    }

    const devServers = yield* DevServerService;

    if (pathname === "/api/dev-servers" && method === "GET") {
      const rawProjectId = url.searchParams.get("projectId");
      if (rawProjectId === null || rawProjectId.length === 0) {
        return Response.json(yield* devServers.list());
      }
      const projectId = decodeProjectId(rawProjectId);
      if (projectId._tag === "None") return jsonError("Invalid projectId query parameter.", 400);
      return Response.json(yield* devServers.list({ projectId: projectId.value }));
    }
    if (pathname === "/api/dev-servers/start" && method === "POST") {
      return yield* respondReusable(
        readAndDecode(request, StartDevServerRequest).pipe(Effect.flatMap(devServers.start)),
      );
    }

    const action = matchRoute(pathname, /^\/api\/dev-servers\/([^/]+)\/(stop|restart|logs)$/);
    if (action === null) return null;

    const id = DevServerId.make(action[0] ?? "");
    if (action[1] === "logs" && method === "GET") {
      const tail = parseTail(url.searchParams.get("tail"));
      if (tail === null) {
        return jsonError(`tail must be an integer from 1 to ${MAX_LOG_TAIL}.`, 400);
      }
      return yield* respond(devServers.logs(id, tail));
    }
    if (action[1] === "stop" && method === "POST") return yield* respond(devServers.stop(id));
    if (action[1] === "restart" && method === "POST") return yield* respond(devServers.restart(id));
    return null;
  });
