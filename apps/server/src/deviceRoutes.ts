import {
  DeviceActionInput,
  DeviceHostId,
  DeviceId,
  DeviceRef,
  SshDeviceHostInput,
  UpdateDeviceSettingsInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, matchRoute, readAndDecode } from "./httpHelpers.ts";
import {
  checkHubRoute,
  createHubSocketRelay,
  forwardRequestHeaders,
  hubPathOf,
  type HubSocketRelay,
  hubRouteRejection,
  isWebSocketUpgrade,
  proxyHubHttp,
  requestedProtocols,
  upstreamUrl,
} from "./services/device/DeviceHubProxy.ts";
import {
  type DeviceErrorReason,
  DeviceService,
  DeviceServiceError,
} from "./services/device/DeviceService.ts";

const ERROR_STATUS: Record<DeviceErrorReason, number> = {
  disabled: 409,
  not_found: 404,
  invalid: 400,
  not_running: 503,
  host: 502,
  operation: 502,
  unsupported: 422,
};

const toErrorResponse = (error: { readonly message: string }): Response =>
  jsonError(error.message, error instanceof DeviceServiceError ? ERROR_STATUS[error.reason] : 400);

const { respond, respondEmpty } = makeResponders(toErrorResponse);

const DEVICE_ROUTE = /^\/api\/devices\/([^/]+)\/([^/]+)\/(detail|action|screenshot)$/;
const SSH_HOST_ROUTE = /^\/api\/devices\/hosts\/ssh\/([^/]+)$/;

const handleHubHttp = (request: Request, url: URL, hubPath: string) =>
  Effect.gen(function* () {
    if (isWebSocketUpgrade(request)) return jsonError("WebSocket upgrade failed.", 400);
    const decision = checkHubRoute(request.method.toUpperCase(), hubPath, false);
    if (decision !== "allowed") return hubRouteRejection(decision);
    const devices = yield* DeviceService;

    return yield* devices.resolveHubUpstream(url.searchParams.get("hostId")).pipe(
      Effect.flatMap((upstream) =>
        Effect.promise(() => proxyHubHttp(request, upstream, hubPath, url.searchParams)),
      ),
      Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
    );
  });

export const handleDeviceApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, DeviceService> =>
  Effect.gen(function* () {
    const { pathname } = url;
    if (pathname !== "/api/devices" && !pathname.startsWith("/api/devices/")) return null;
    const hubPath = hubPathOf(pathname);
    if (hubPath !== null) return yield* handleHubHttp(request, url, hubPath);

    const method = request.method.toUpperCase();
    const devices = yield* DeviceService;

    if (method === "GET" && pathname === "/api/devices/state")
      return yield* respond(devices.getState);
    if (method === "PATCH" && pathname === "/api/devices/settings") {
      return yield* respond(
        readAndDecode(request, UpdateDeviceSettingsInput).pipe(
          Effect.flatMap(devices.updateSettings),
        ),
      );
    }
    if (method === "GET" && pathname === "/api/devices/list")
      return yield* respond(devices.listDevices);
    if (method === "POST" && pathname === "/api/devices/open") {
      return yield* respond(
        readAndDecode(request, DeviceRef).pipe(Effect.flatMap(devices.openDevice)),
      );
    }
    if (method === "POST" && pathname === "/api/devices/shutdown") {
      return yield* respondEmpty(
        readAndDecode(request, DeviceRef).pipe(Effect.flatMap(devices.shutdownDevice)),
      );
    }
    if (method === "POST" && pathname === "/api/devices/hosts/ssh/test") {
      return yield* respond(
        readAndDecode(request, SshDeviceHostInput).pipe(Effect.flatMap(devices.testSshHost)),
      );
    }
    if (method === "POST" && pathname === "/api/devices/hosts/ssh") {
      return yield* respond(
        readAndDecode(request, SshDeviceHostInput).pipe(Effect.flatMap(devices.addSshHost)),
        201,
      );
    }

    const sshHost = matchRoute(pathname, SSH_HOST_ROUTE);
    if (method === "DELETE" && sshHost !== null) {
      return yield* respond(devices.removeSshHost(DeviceHostId.make(sshHost[0]!)));
    }

    const deviceRoute = matchRoute(pathname, DEVICE_ROUTE);
    if (deviceRoute === null) return null;
    const ref = {
      hostId: DeviceHostId.make(deviceRoute[0]!),
      deviceId: DeviceId.make(deviceRoute[1]!),
    };
    const action = deviceRoute[2];

    if (method === "GET" && action === "detail")
      return yield* respond(devices.getDeviceDetail(ref));
    if (method === "POST" && action === "action") {
      return yield* respondEmpty(
        readAndDecode(request, DeviceActionInput).pipe(
          Effect.flatMap((input) => devices.runAction(ref, input)),
        ),
      );
    }
    if (method === "GET" && action === "screenshot") {
      return yield* devices.screenshot(ref).pipe(
        Effect.map(
          (png) =>
            new Response(new Uint8Array(png), {
              headers: { "content-type": "image/png", "cache-control": "no-store, no-transform" },
            }),
        ),
        Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
      );
    }

    return null;
  });

export type HubSocketPlan =
  | {
      readonly kind: "upgrade";
      readonly relay: HubSocketRelay;
      readonly protocol: string | null;
    }
  | { readonly kind: "reject"; readonly response: Response };

const reject = (response: Response): HubSocketPlan => ({ kind: "reject", response });

export const prepareHubSocket = (
  request: Request,
  url: URL,
): Effect.Effect<HubSocketPlan, never, DeviceService> =>
  Effect.gen(function* () {
    const hubPath = hubPathOf(url.pathname);
    const decision =
      hubPath === null ? "not_found" : checkHubRoute(request.method.toUpperCase(), hubPath, true);
    if (hubPath === null || decision !== "allowed") {
      return reject(hubRouteRejection(decision === "allowed" ? "not_found" : decision));
    }
    const devices = yield* DeviceService;

    return yield* devices.resolveHubUpstream(url.searchParams.get("hostId")).pipe(
      Effect.map((upstream): HubSocketPlan => {
        const protocols = requestedProtocols(request);
        const target = upstreamUrl(upstream, hubPath, url.searchParams).replace(/^http/, "ws");
        const relay = createHubSocketRelay(
          target,
          forwardRequestHeaders(request.headers, upstream),
          protocols,
        );
        return { kind: "upgrade", relay, protocol: protocols[0] ?? null };
      }),
      Effect.catch((error) => Effect.succeed(reject(toErrorResponse(error)))),
    );
  });
