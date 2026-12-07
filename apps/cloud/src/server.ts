import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Clock from "./clock.ts";
import * as CloudConfig from "./config.ts";
import * as CloudDatabase from "./db/CloudDatabase.ts";
import * as GithubOAuth from "./GithubOAuth.ts";
import { apiRoutes } from "./http/apiRoutes.ts";
import { authRoutes } from "./http/authRoutes.ts";
import { clientAddress } from "./http/context.ts";
import { pageRoutes } from "./http/pageRoutes.ts";
import { type CloudServices, UNKNOWN_ROUTE, makeRouter } from "./http/router.ts";
import * as RateLimiter from "./RateLimiter.ts";
import * as AccountHasher from "./services/AccountHasher.ts";
import * as AccountService from "./services/AccountService.ts";
import * as DeviceAuthService from "./services/DeviceAuthService.ts";
import * as EnvironmentService from "./services/EnvironmentService.ts";
import * as GithubSignIn from "./services/GithubSignIn.ts";
import * as MetricsService from "./services/MetricsService.ts";
import * as PairingService from "./services/PairingService.ts";
import * as PasswordAuth from "./services/PasswordAuth.ts";
import * as SettingsService from "./services/SettingsService.ts";
import * as TelemetryService from "./services/TelemetryService.ts";

export interface StartCloudServerOptions {
  readonly config: CloudConfig.CloudConfigValues;
  readonly githubOAuthLayer?: Layer.Layer<GithubOAuth.GithubOAuth, never, CloudConfig.CloudConfig>;
  readonly clockLayer?: Layer.Layer<Clock.Clock>;
}

export interface CloudServerHandle {
  readonly url: string;
  readonly port: number;
  readonly stop: () => Promise<void>;
}

/** Bun refuses anything larger outright; routes enforce their own, smaller caps. */
const MAX_REQUEST_BODY_BYTES = 256 * 1024;

const makeCloudLayer = (options: StartCloudServerOptions) => {
  const base = Layer.mergeAll(
    CloudConfig.layer(options.config),
    options.clockLayer ?? Clock.liveLayer,
  );
  const infra = Layer.mergeAll(CloudDatabase.layer, RateLimiter.layer).pipe(
    Layer.provideMerge(base),
  );
  const github = (options.githubOAuthLayer ?? GithubOAuth.liveLayer).pipe(
    Layer.provideMerge(infra),
  );
  const accounts = AccountService.layer.pipe(Layer.provideMerge(github));
  const services = Layer.mergeAll(
    GithubSignIn.layer,
    PasswordAuth.layer,
    AccountHasher.layer,
    DeviceAuthService.layer,
    PairingService.layer,
    EnvironmentService.layer,
    SettingsService.layer,
    TelemetryService.layer,
    MetricsService.layer,
  );

  return services.pipe(Layer.provideMerge(accounts));
};

const route = makeRouter([...pageRoutes, ...authRoutes, ...apiRoutes]);

const UNTRUSTED_PROXY_WARNING =
  "A request arrived with proxy headers, but SCUTTLE_CLOUD_TRUST_PROXY is off, so every client shares the proxy's rate-limit bucket. Set SCUTTLE_CLOUD_TRUST_PROXY=1 behind a reverse proxy.";

/** Logs the untrusted-proxy warning on the first proxied request only, without the address. */
const makeProxyWarning = (trustProxy: boolean) => {
  let warned = trustProxy;

  return (proxied: boolean): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (warned || !proxied) return Effect.void;
      warned = true;

      return Effect.logWarning(UNTRUSTED_PROXY_WARNING);
    });
};

const handleRequest = (
  request: Request,
  socketIp: string | null,
  trustProxy: boolean,
  warnUntrustedProxy: (proxied: boolean) => Effect.Effect<void>,
): Effect.Effect<Response, never, CloudServices> =>
  Effect.gen(function* () {
    const url = new URL(request.url);
    const { proxied, ...address } = clientAddress(request, socketIp, trustProxy);
    yield* warnUntrustedProxy(proxied);
    const dispatched = yield* route({ request, url, ...address }).pipe(
      Effect.catchCause((cause) =>
        Effect.logError(`Unhandled failure: ${Cause.squash(cause)}`).pipe(
          Effect.as({
            route: UNKNOWN_ROUTE,
            response: Response.json(
              { error: "The server hit an unexpected error." },
              { status: 500 },
            ),
          }),
        ),
      ),
    );
    const metrics = yield* MetricsService.MetricsService;
    yield* metrics.recordRequest(dispatched.route, dispatched.response.status);
    dispatched.response.headers.set("X-Content-Type-Options", "nosniff");

    return dispatched.response;
  });

/** Boots the cloud server; tests pass fake GitHub and clock layers, `main.ts` never does. */
export const startCloudServer = async (
  options: StartCloudServerOptions,
): Promise<CloudServerHandle> => {
  const { config } = options;
  const runtime = ManagedRuntime.make(makeCloudLayer(options));
  await runtime.runPromise(Effect.void);
  const warnUntrustedProxy = makeProxyWarning(config.trustProxy);

  const server = Bun.serve({
    hostname: config.host,
    port: config.port,
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    fetch: (request, bunServer) =>
      runtime.runPromise(
        handleRequest(
          request,
          bunServer.requestIP(request)?.address ?? null,
          config.trustProxy,
          warnUntrustedProxy,
        ),
      ),
  });
  const port = server.port ?? config.port;
  const host = config.host === "0.0.0.0" ? "127.0.0.1" : config.host;

  return {
    url: `http://${host.includes(":") ? `[${host}]` : host}:${port}`,
    port,
    stop: async () => {
      await server.stop(true);
      await runtime.dispose();
    },
  };
};
