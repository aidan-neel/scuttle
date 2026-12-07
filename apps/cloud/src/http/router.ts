import * as Effect from "effect/Effect";
import type { Clock } from "../clock.ts";
import type { CloudConfig } from "../config.ts";
import type { CloudDatabase } from "../db/CloudDatabase.ts";
import { errorResponse, RateLimited } from "../errors.ts";
import type { GithubOAuth } from "../GithubOAuth.ts";
import { type RateLimitBucket, RateLimiter } from "../RateLimiter.ts";
import type { AccountHasher } from "../services/AccountHasher.ts";
import type { AccountService } from "../services/AccountService.ts";
import type { DeviceAuthService } from "../services/DeviceAuthService.ts";
import type { EnvironmentService } from "../services/EnvironmentService.ts";
import type { GithubSignIn } from "../services/GithubSignIn.ts";
import type { MetricsService } from "../services/MetricsService.ts";
import type { PairingService } from "../services/PairingService.ts";
import type { PasswordAuth } from "../services/PasswordAuth.ts";
import type { SettingsService } from "../services/SettingsService.ts";
import type { TelemetryService } from "../services/TelemetryService.ts";
import type { RequestContext } from "./context.ts";

export type CloudServices =
  | CloudConfig
  | Clock
  | CloudDatabase
  | RateLimiter
  | GithubOAuth
  | AccountService
  | AccountHasher
  | PasswordAuth
  | GithubSignIn
  | DeviceAuthService
  | PairingService
  | EnvironmentService
  | SettingsService
  | TelemetryService
  | MetricsService;

export type Handler = (ctx: RequestContext) => Effect.Effect<Response, never, CloudServices>;

export interface Route {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  /** Pattern such as `/v1/environments/:id/heartbeat`; also the `route` label in metrics. */
  readonly path: string;
  /** Per-IP limit applied before the handler runs. */
  readonly rateLimit?: RateLimitBucket;
  readonly handle: Handler;
}

interface CompiledRoute extends Route {
  readonly regex: RegExp;
}

export const UNKNOWN_ROUTE = "other";

const compile = (route: Route): CompiledRoute => ({
  ...route,
  regex: new RegExp(`^${route.path.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`),
});

const decodeParams = (
  groups: Record<string, string> | undefined,
): Record<string, string> | null => {
  try {
    return Object.fromEntries(
      Object.entries(groups ?? {}).map(([key, value]) => [key, decodeURIComponent(value)]),
    );
  } catch {
    return null;
  }
};

const tooManyRequests = new RateLimited({
  message: "Too many requests from this address. Wait a minute and try again.",
});

export interface Dispatched {
  readonly route: string;
  readonly response: Response;
}

export const makeRouter = (routes: ReadonlyArray<Route>) => {
  const table = routes.map(compile);

  return (base: Omit<RequestContext, "params">): Effect.Effect<Dispatched, never, CloudServices> =>
    Effect.gen(function* () {
      const pathMatches = table.filter((route) => route.regex.test(base.url.pathname));
      if (pathMatches.length === 0) {
        return {
          route: UNKNOWN_ROUTE,
          response: Response.json(
            { error: `No route matches ${base.url.pathname}.` },
            { status: 404 },
          ),
        };
      }
      const route = pathMatches.find((candidate) => candidate.method === base.request.method);
      if (route === undefined) {
        const allow = pathMatches.map((candidate) => candidate.method).join(", ");
        const response = Response.json(
          { error: `Use ${allow} for this route.` },
          { status: 405, headers: { Allow: allow } },
        );

        return { route: pathMatches[0]?.path ?? UNKNOWN_ROUTE, response };
      }
      const params = decodeParams(route.regex.exec(base.url.pathname)?.groups);
      if (params === null) {
        const response = Response.json({ error: "The URL path is not valid." }, { status: 400 });

        return { route: route.path, response };
      }
      if (route.rateLimit !== undefined) {
        const limiter = yield* RateLimiter;
        const allowed = yield* limiter.take(route.rateLimit, `ip:${base.clientIp}`);
        if (!allowed) {
          const response = errorResponse(tooManyRequests);
          response.headers.set("Retry-After", "60");

          return { route: route.path, response };
        }
      }

      return { route: route.path, response: yield* route.handle({ ...base, params }) };
    });
};
