import {
  SaveProviderApiKeyInput,
  StartProviderLoginInput,
  SubmitProviderLoginCodeInput,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { jsonError, makeResponders, readAndDecode } from "./httpHelpers.ts";
import { isAllowedLocalOrigin } from "./httpResponse.ts";
import { ProviderAuthService } from "./providers/ProviderAuthService.ts";
import { ProviderAuthError } from "./providers/providerAuthError.ts";

const ROUTE_PREFIX = "/api/provider-auth/";
const MUTATING_METHODS = new Set(["POST", "PUT", "DELETE"]);

type ProviderAuthServiceShape = ProviderAuthService["Service"];

const { respond } = makeResponders((error) =>
  jsonError(error.message, error instanceof ProviderAuthError ? error.httpStatus : 400),
);

const decodeSegments = (path: string): ReadonlyArray<string> | null => {
  try {
    return path.split("/").map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
};

const originHost = (origin: string): string | null => {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
};

/** A page on another site can send simple cross-origin POSTs here; only Scuttle's own pages may change auth. */
const isForeignOrigin = (req: Request, url: URL): boolean => {
  const origin = req.headers.get("origin");
  if (origin === null || isAllowedLocalOrigin(origin)) return false;
  return originHost(origin) !== url.host;
};

const respondWith = (status: number, message: string) => Effect.succeed(jsonError(message, status));

const decodeStartLogin = Schema.decodeUnknownSync(StartProviderLoginInput);

const readOptionalStartLogin = (req: Request) =>
  Effect.tryPromise({
    try: async () => {
      const text = (await req.text()).trim();
      if (text.length === 0) return {};
      return decodeStartLogin(JSON.parse(text));
    },
    catch: () =>
      new ProviderAuthError({ reason: "invalid", detail: "The sign-in request isn't valid." }),
  });

const handleLoginRoute = (input: {
  readonly req: Request;
  readonly method: string;
  readonly id: ProviderId;
  readonly sessionId: string | undefined;
  readonly tail: string | undefined;
  readonly auth: ProviderAuthServiceShape;
}): Effect.Effect<Response | null> => {
  const { req, method, id, sessionId, tail, auth } = input;
  if (sessionId === undefined) {
    if (method !== "POST") return Effect.succeed(null);
    return respond(
      readOptionalStartLogin(req).pipe(Effect.flatMap((opts) => auth.startLogin(id, opts))),
    );
  }

  if (sessionId.length === 0) return respondWith(400, "The sign-in id is missing.");
  if (tail === undefined && method === "GET") return respond(auth.getLogin(id, sessionId));
  if (tail === undefined && method === "DELETE") return respond(auth.cancelLogin(id, sessionId));
  if (tail !== "code" || method !== "POST") return Effect.succeed(null);

  return respond(
    readAndDecode(req, SubmitProviderLoginCodeInput).pipe(
      Effect.flatMap((decoded) => auth.submitLoginCode(id, sessionId, decoded.code)),
    ),
  );
};

export const handleProviderAuthRoute = (
  req: Request,
  url: URL,
  auth: ProviderAuthServiceShape,
): Effect.Effect<Response | null> => {
  const method = req.method.toUpperCase();
  const pathname = url.pathname;

  if (method === "GET" && pathname === "/api/provider-auth") return respond(auth.listInfo());
  if (!pathname.startsWith(ROUTE_PREFIX)) return Effect.succeed(null);

  const segments = decodeSegments(pathname.slice(ROUTE_PREFIX.length));
  if (segments === null) return respondWith(400, "The request path isn't valid.");

  const [rawId, action, sessionId, tail, ...extra] = segments;
  if (rawId === undefined || rawId.length === 0 || extra.length > 0) return Effect.succeed(null);

  const owned =
    (action === undefined && sessionId === undefined) ||
    (action === "login" && (tail === undefined || tail === "code")) ||
    ((action === "api-key" || action === "sign-out") && sessionId === undefined);
  if (!owned) return Effect.succeed(null);

  if (MUTATING_METHODS.has(method) && isForeignOrigin(req, url))
    return respondWith(403, "Requests from other sites can't change sign-in.");

  const id = ProviderId.make(rawId);

  if (action === undefined && method === "GET") return respond(auth.getInfo(id));

  if (action === "login") return handleLoginRoute({ req, method, id, sessionId, tail, auth });

  if (action === "api-key" && method === "PUT") {
    return respond(
      readAndDecode(req, SaveProviderApiKeyInput).pipe(
        Effect.flatMap((input) => auth.saveApiKey(id, input.apiKey)),
      ),
    );
  }

  if (action === "api-key" && method === "DELETE") return respond(auth.removeApiKey(id));
  if (action === "sign-out" && method === "POST") return respond(auth.signOut(id));

  return Effect.succeed(null);
};

export const handleProviderAuthApiRequest = (
  req: Request,
  url: URL,
): Effect.Effect<Response | null, never, ProviderAuthService> =>
  Effect.gen(function* () {
    const auth = yield* ProviderAuthService;
    return yield* handleProviderAuthRoute(req, url, auth);
  });
