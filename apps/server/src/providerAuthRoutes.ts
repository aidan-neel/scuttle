import { SaveProviderApiKeyInput, SubmitProviderLoginCodeInput } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, readAndDecode } from "./httpHelpers.ts";
import { ProviderAuthService } from "./providers/ProviderAuthService.ts";
import { ProviderAuthError } from "./providers/providerAuthError.ts";

const ROUTE_PATTERN =
  /^\/api\/provider-auth\/([^/]+)(\/login|\/login\/code|\/api-key|\/sign-out)?$/;

type ProviderAuthServiceShape = ProviderAuthService["Service"];

const { respond } = makeResponders((error) =>
  jsonError(error.message, error instanceof ProviderAuthError ? error.httpStatus : 400),
);

export const handleProviderAuthRoute = (
  req: Request,
  url: URL,
  auth: ProviderAuthServiceShape,
): Effect.Effect<Response | null> => {
  const method = req.method.toUpperCase();
  const pathname = url.pathname;

  if (method === "GET" && pathname === "/api/provider-auth") return respond(auth.listInfo());

  const match = ROUTE_PATTERN.exec(pathname);
  if (match === null) return Effect.succeed(null);

  const id = ProviderId.make(decodeURIComponent(match[1]!));
  const suffix = match[2] ?? "";

  if (suffix === "" && method === "GET") return respond(auth.getInfo(id));

  if (suffix === "/login") {
    if (method === "POST") return respond(auth.startLogin(id));
    if (method === "GET") return respond(auth.getLogin(id));
    if (method === "DELETE") return respond(auth.cancelLogin(id));
  }

  if (suffix === "/login/code" && method === "POST") {
    return respond(
      readAndDecode(req, SubmitProviderLoginCodeInput).pipe(
        Effect.flatMap((input) => auth.submitLoginCode(id, input.code)),
      ),
    );
  }

  if (suffix === "/api-key" && method === "PUT") {
    return respond(
      readAndDecode(req, SaveProviderApiKeyInput).pipe(
        Effect.flatMap((input) => auth.saveApiKey(id, input.apiKey)),
      ),
    );
  }

  if (suffix === "/api-key" && method === "DELETE") return respond(auth.removeApiKey(id));
  if (suffix === "/sign-out" && method === "POST") return respond(auth.signOut(id));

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
