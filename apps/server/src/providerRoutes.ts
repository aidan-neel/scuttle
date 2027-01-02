import { CreateProviderInstanceInput, ProviderConfigPatch } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { matchRoute, notFoundByMessage, readAndDecode } from "./httpHelpers.ts";
import { wantsGzipJsonResponse } from "./httpResponse.ts";
import {
  cachedJsonResponse,
  passthroughResponseCache,
  ResponseCache,
  type ResponseCacheShape,
} from "./responseCache.ts";
import * as ProviderService from "./services/ProviderService.ts";

type ProviderServiceShape = ProviderService.ProviderService["Service"];

const { respond, respondEmpty } = notFoundByMessage;

export const handleProviderRoute = (
  req: Request,
  url: URL,
  providers: ProviderServiceShape,
  method: string,
  cache: ResponseCacheShape = passthroughResponseCache,
): Effect.Effect<Response | null> => {
  const pathname = url.pathname;
  const upperMethod = method.toUpperCase();

  if (upperMethod === "GET" && pathname === "/api/providers") {
    return cachedJsonResponse(
      cache,
      pathname,
      providers.listSnapshots().pipe(Effect.map((list) => Response.json(list))),
      { gzip: wantsGzipJsonResponse(req, url), live: { kind: "none" } },
    );
  }

  if (upperMethod === "POST" && pathname === "/api/providers") {
    return respond(
      readAndDecode(req, CreateProviderInstanceInput).pipe(
        Effect.flatMap((input) => providers.createInstance(input)),
      ),
      201,
    );
  }

  if (upperMethod === "POST" && pathname === "/api/providers/refresh") {
    return providers.refreshAll().pipe(Effect.map((list) => Response.json(list)));
  }

  const providerById = matchRoute(pathname, /^\/api\/providers\/([^/]+)$/);
  if (providerById !== null) {
    const id = ProviderId.make(providerById[0]!);
    if (upperMethod === "PATCH") {
      return respond(
        readAndDecode(req, ProviderConfigPatch).pipe(
          Effect.flatMap((patch) => providers.updateConfig(id, patch)),
        ),
      );
    }
    if (upperMethod === "DELETE") {
      return respondEmpty(providers.deleteInstance(id));
    }
  }

  return Effect.succeed(null);
};

export const handleProviderApiRequest = (
  req: Request,
  url: URL,
): Effect.Effect<Response | null, never, ProviderService.ProviderService | ResponseCache> =>
  Effect.gen(function* () {
    const providers = yield* ProviderService.ProviderService;
    const cache = yield* ResponseCache;
    return yield* handleProviderRoute(req, url, providers, req.method, cache);
  });
