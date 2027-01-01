import * as NodeOS from "node:os";
import { BOTS_MCP_PATH } from "@scuttle/contracts";
import type { ServerConfigValues } from "../config.ts";
import { jsonError } from "../httpHelpers.ts";
import { WEBHOOK_ROUTE_PREFIX } from "../services/schedule/webhook.ts";
import { loadSessionKey, makeBrowserSessions } from "./browserSession.ts";
import { makeLoginCodes } from "./loginCodes.ts";
import { guardRequest, type HostRules, parseAllowedHosts } from "./requestGuard.ts";
import { bearerToken, sameSecret } from "./secretToken.ts";
import {
  AUTH_CHALLENGE,
  agentTokenFor,
  HEALTH_PATH,
  isAgentRoute,
  LOGIN_CODE_PATH,
  LOGIN_PATH,
  PEER_TOKEN_PATH,
} from "./serverToken.ts";

type Caller = "owner" | "browser" | "agent" | "stranger";

const SIGNED_OUT_PAGE =
  "Scuttle needs a sign-in link.\n\nRun `scuttle open` on this machine to get one.\n";
const PRIVATE_HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

const signedOutPage = () =>
  new Response(SIGNED_OUT_PAGE, {
    status: 401,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...PRIVATE_HEADERS },
  });

const unauthorized = () => {
  const response = jsonError("Send the Scuttle server token as a bearer token.", 401);
  response.headers.set("WWW-Authenticate", AUTH_CHALLENGE);
  return response;
};

/** These routes check a token or signature of their own. */
const hasOwnAuth = (pathname: string) =>
  pathname === "/mcp" ||
  pathname === BOTS_MCP_PATH ||
  pathname.startsWith(`${WEBHOOK_ROUTE_PREFIX}/`);

const isProtected = (request: Request, pathname: string) =>
  /^\/(?:api|ws)(?:\/|$)/.test(pathname) || request.headers.has("upgrade");

const readHostRules = (boundHost: string, env: NodeJS.ProcessEnv): HostRules => ({
  boundHost,
  machineName: NodeOS.hostname(),
  extraHosts: [
    ...parseAllowedHosts(env.SCUTTLE_ALLOWED_HOSTS),
    ...parseAllowedHosts(env.SCUTTLE_REACHABILITY_URL),
  ],
});

export const makeServerAuth = (options: {
  readonly config: Pick<ServerConfigValues, "authToken" | "dataDir" | "host">;
  readonly desktopInstance?: string | undefined;
  readonly env?: NodeJS.ProcessEnv;
}) => {
  const { config, desktopInstance, env = process.env } = options;
  const { authToken } = config;
  const agentToken = agentTokenFor(authToken);
  const rules = readHostRules(config.host, env);
  const sessions = makeBrowserSessions(loadSessionKey(config.dataDir));
  const loginCodes = makeLoginCodes();

  const callerOf = (request: Request, port: number): Caller => {
    const token = bearerToken(request.headers.get("authorization"));
    if (token !== null) {
      if (sameSecret(token, authToken)) return "owner";
      return sameSecret(token, agentToken) ? "agent" : "stranger";
    }
    return sessions.isSignedIn(request.headers.get("cookie"), port) ? "browser" : "stranger";
  };

  const signIn = (request: Request, url: URL, port: number): Response => {
    if (request.method !== "GET") return jsonError("Method not allowed.", 405);
    const token = url.searchParams.get("token") ?? "";
    if (!sameSecret(token, authToken) && !loginCodes.redeem(token)) return signedOutPage();
    return new Response(null, {
      status: 303,
      headers: { Location: "/", "Set-Cookie": sessions.setCookie(port), ...PRIVATE_HEADERS },
    });
  };

  /** Only a caller that already holds the server token gets another secret. */
  const issueSecret = (request: Request, pathname: string, caller: Caller): Response => {
    if (caller !== "owner") return jsonError("This needs the Scuttle server token.", 403);
    const route = `${request.method} ${pathname}`;
    if (route === `GET ${PEER_TOKEN_PATH}`)
      return Response.json({ token: authToken }, { headers: PRIVATE_HEADERS });
    if (route === `POST ${LOGIN_CODE_PATH}`)
      return Response.json({ code: loginCodes.issue() }, { headers: PRIVATE_HEADERS });
    return jsonError("Not found.", 404);
  };

  const health = () =>
    Response.json(
      { status: "ok" },
      {
        headers: {
          "Cache-Control": "no-store",
          ...(desktopInstance === undefined ? {} : { "X-Scuttle-Instance": desktopInstance }),
        },
      },
    );

  return {
    /** Answers sign-in and health itself, and refuses whatever the caller may not reach. */
    intercept: (request: Request, url: URL, port: number): Response | null => {
      const { pathname } = url;
      if (pathname.startsWith(`${WEBHOOK_ROUTE_PREFIX}/`)) return null;

      const verdict = guardRequest(request, rules);
      if (verdict.kind === "reject") return jsonError(verdict.message, 403);
      if (pathname === HEALTH_PATH) return health();
      if (pathname === LOGIN_PATH) return signIn(request, url, port);
      if (hasOwnAuth(pathname) || !isProtected(request, pathname)) return null;

      const caller = callerOf(request, port);
      if (caller === "stranger") return unauthorized();
      if (caller === "agent" && !isAgentRoute(request.method, pathname))
        return jsonError("The agent token can't open this route.", 403);
      return pathname.startsWith("/api/auth/") ? issueSecret(request, pathname, caller) : null;
    },
    /** Keeps the app page behind the sign-in and renews the session on each visit. */
    guardPage: (request: Request, port: number, page: Response): Response => {
      if (!page.headers.get("content-type")?.startsWith("text/html")) return page;
      if (callerOf(request, port) === "stranger") return signedOutPage();
      page.headers.append("Set-Cookie", sessions.setCookie(port));
      return page;
    },
  };
};

export type ServerAuth = ReturnType<typeof makeServerAuth>;
