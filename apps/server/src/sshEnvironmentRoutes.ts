import {
  EnvironmentId,
  type SshConfigHostList,
  SshEnvironmentInput,
  type SshEnvironmentList,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, matchRoute, readAndDecode } from "./httpHelpers.ts";
import { SshEnvironmentError } from "./services/environment/ssh/remoteScuttle.ts";
import { SshEnvironmentService } from "./services/environment/ssh/SshEnvironmentService.ts";
import { isTrustedOrigin } from "./trustedOrigin.ts";

const { respond, respondEmpty } = makeResponders((error) => {
  if (!(error instanceof SshEnvironmentError)) return jsonError(error.message, 400);

  return jsonError(error.message, error.reason === "not_found" ? 404 : 502);
});

const ROOT = "/api/ssh-environments";
const ENVIRONMENT_ROUTE = /^\/api\/ssh-environments\/([^/]+)$/;
const RECONNECT_ROUTE = /^\/api\/ssh-environments\/([^/]+)\/reconnect$/;

export const handleSshEnvironmentApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, SshEnvironmentService> =>
  Effect.gen(function* () {
    const { pathname } = url;
    if (pathname !== ROOT && !pathname.startsWith(`${ROOT}/`)) return null;
    if (!isTrustedOrigin(request.headers.get("origin"), url)) {
      return jsonError("Only Scuttle can manage SSH environments.", 403);
    }

    const method = request.method.toUpperCase();
    const environments = yield* SshEnvironmentService;

    if (pathname === ROOT && method === "GET") {
      return yield* respond(
        environments
          .list()
          .pipe(Effect.map((list): SshEnvironmentList => ({ environments: list }))),
      );
    }
    if (pathname === ROOT && method === "POST") {
      return yield* respond(
        readAndDecode(request, SshEnvironmentInput).pipe(Effect.flatMap(environments.add)),
        201,
      );
    }

    if (pathname === `${ROOT}/config-hosts` && method === "GET") {
      return yield* respond(
        environments.configHosts().pipe(Effect.map((hosts): SshConfigHostList => ({ hosts }))),
      );
    }

    const reconnect = matchRoute(pathname, RECONNECT_ROUTE);
    if (reconnect !== null && method === "POST") {
      return yield* respond(environments.reconnect(EnvironmentId.make(reconnect[0]!)));
    }

    const match = matchRoute(pathname, ENVIRONMENT_ROUTE);
    if (match === null) return null;
    const id = EnvironmentId.make(match[0]!);
    if (method === "PUT") {
      return yield* respond(
        readAndDecode(request, SshEnvironmentInput).pipe(
          Effect.flatMap((input) => environments.update(id, input)),
        ),
      );
    }
    if (method === "DELETE") return yield* respondEmpty(environments.remove(id));

    return null;
  });
