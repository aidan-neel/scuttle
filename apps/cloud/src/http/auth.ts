import * as Effect from "effect/Effect";
import { CloudConfig } from "../config.ts";
import { Forbidden, Unauthorized } from "../errors.ts";
import { AccountService } from "../services/AccountService.ts";
import { type EnvironmentActor, EnvironmentService } from "../services/EnvironmentService.ts";
import { isTokenOf, secretsEqual } from "../tokens.ts";
import type { RequestContext } from "./context.ts";
import { SESSION_COOKIE, readCookie } from "./cookies.ts";

export const bearerToken = (request: Request): string | null => {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") ?? "");

  return match?.[1] ?? null;
};

const signedOut = new Unauthorized({
  message: "Sign in first: send `Authorization: Bearer <session token>`.",
});

const crossOrigin = new Forbidden({
  message: "The browser session only works on requests from this site's own pages.",
});

/** The bearer token, or the session cookie when the `Origin` header proves a same-site request. */
export const sessionCredential = Effect.fn("auth.sessionCredential")(function* (
  ctx: RequestContext,
) {
  const { publicUrl } = yield* CloudConfig;
  const bearer = bearerToken(ctx.request);
  if (bearer !== null) return bearer;

  const cookie = readCookie(ctx.request, SESSION_COOKIE);
  if (cookie === null) return yield* signedOut;
  if (ctx.request.headers.get("origin") !== publicUrl) return yield* crossOrigin;

  return cookie;
});

export const requireUser = Effect.fn("auth.requireUser")(function* (ctx: RequestContext) {
  const token = yield* sessionCredential(ctx);
  const accounts = yield* AccountService;

  return yield* accounts.authenticate(token);
});

/** Read-only lookup for HTML pages: top-level navigations carry no `Origin`, so none is required. */
export const pageUser = Effect.fn("auth.pageUser")(function* (ctx: RequestContext) {
  const cookie = readCookie(ctx.request, SESSION_COOKIE);
  if (cookie === null) return null;
  const accounts = yield* AccountService;

  return yield* accounts
    .authenticate(cookie)
    .pipe(Effect.catchTag("Unauthorized", () => Effect.succeed(null)));
});

/** The environment a machine token belongs to; a missing or unknown token fails before any body is read. */
export const requireMachine = Effect.fn("auth.requireMachine")(function* (ctx: RequestContext) {
  const environments = yield* EnvironmentService;

  return yield* environments.authenticateMachine(bearerToken(ctx.request) ?? "");
});

export const environmentActor = Effect.fn("auth.environmentActor")(function* (ctx: RequestContext) {
  const bearer = bearerToken(ctx.request);
  if (bearer !== null && isTokenOf("machine", bearer)) {
    const environmentId = yield* requireMachine(ctx);

    return { kind: "machine", environmentId } satisfies EnvironmentActor;
  }
  const user = yield* requireUser(ctx);

  return { kind: "user", user } satisfies EnvironmentActor;
});

/** With a metrics token, require it; without one, only a local, unproxied scraper may read. */
export const authorizeMetrics = Effect.fn("auth.authorizeMetrics")(function* (ctx: RequestContext) {
  const { metricsToken } = yield* CloudConfig;
  if (metricsToken === null) {
    if (ctx.isLocal) return;
    return yield* new Forbidden({
      message: "Set SCUTTLE_CLOUD_METRICS_TOKEN to scrape /metrics from another host.",
    });
  }
  const bearer = bearerToken(ctx.request);
  if (bearer === null || !secretsEqual(bearer, metricsToken)) {
    return yield* new Unauthorized({
      message: "Send `Authorization: Bearer <SCUTTLE_CLOUD_METRICS_TOKEN>` to read /metrics.",
    });
  }
});
