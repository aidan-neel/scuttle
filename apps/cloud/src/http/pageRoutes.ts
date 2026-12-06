import { type CloudUser, type PairingCode, normalizePairingCode } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { marked } from "marked";
import privacyMarkdown from "../../../../PRIVACY.md" with { type: "text" };
import installScript from "../../../../scripts/install.sh" with { type: "text" };
import { CloudConfig } from "../config.ts";
import { PairingService } from "../services/PairingService.ts";
import type { RequestContext } from "./context.ts";
import { pageUser } from "./auth.ts";
import {
  type ApprovePageInput,
  type Page,
  type PairingLookup,
  approvePage,
  contentSecurityPolicy,
  privacyPage,
} from "./pages.ts";
import { handleError } from "./respond.ts";
import type { Route } from "./router.ts";

/** The installer's default cloud URL, which each server rewrites to its own public URL. */
const INSTALL_DEFAULT_URL = "${SCUTTLE_CLOUD_URL:-https://api.usescuttle.com}";

const installScriptFor = (publicUrl: string): string =>
  installScript.replaceAll(INSTALL_DEFAULT_URL, `\${SCUTTLE_CLOUD_URL:-${publicUrl}}`);

const privacyHtml = marked.parse(privacyMarkdown, { async: false });

const htmlResponse = ({ html, nonce }: Page): Response =>
  new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": contentSecurityPolicy(nonce),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
    },
  });

const missingPairing = (error: { readonly message: string }) =>
  Effect.succeed<PairingLookup>({ kind: "missing", message: error.message });

const lookUpPairing = (ctx: RequestContext, user: CloudUser, code: PairingCode) =>
  Effect.gen(function* () {
    const pairing = yield* PairingService;

    return yield* pairing.describePending({ user, clientIp: ctx.clientIp }, code).pipe(
      Effect.map((machine): PairingLookup => ({ kind: "found", machine })),
      Effect.catchTags({ NotFound: missingPairing, RateLimited: missingPairing }),
    );
  });

const approveRoute = (kind: ApprovePageInput["kind"]): Route => ({
  method: "GET",
  path: `/${kind}`,
  handle: (ctx) =>
    Effect.gen(function* () {
      const user = yield* pageUser(ctx);
      const code = normalizePairingCode(ctx.url.searchParams.get("code") ?? "");
      const returnPath = code === null ? `/${kind}` : `/${kind}?code=${code}`;
      const signInUrl = `/v1/auth/github/start?return=${encodeURIComponent(returnPath)}`;
      const pairing =
        kind === "pair" && user !== null && code !== null
          ? yield* lookUpPairing(ctx, user, code)
          : null;

      return htmlResponse(approvePage({ kind, code, user, signInUrl, pairing }));
    }).pipe(Effect.catch(handleError)),
});

export const pageRoutes: ReadonlyArray<Route> = [
  {
    method: "GET",
    path: "/healthz",
    handle: () => Effect.succeed(Response.json({ ok: true })),
  },
  approveRoute("pair"),
  approveRoute("device"),
  {
    method: "GET",
    path: "/privacy",
    handle: () => Effect.succeed(htmlResponse(privacyPage(privacyHtml))),
  },
  {
    method: "GET",
    path: "/install.sh",
    handle: () =>
      Effect.gen(function* () {
        const { publicUrl } = yield* CloudConfig;

        return new Response(installScriptFor(publicUrl), {
          headers: { "Content-Type": "text/x-shellscript; charset=utf-8" },
        });
      }),
  },
];
