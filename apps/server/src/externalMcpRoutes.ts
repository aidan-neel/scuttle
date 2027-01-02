import { omitUndefined } from "@scuttle/shared/object";
import { CreateExternalMcpServerInput, UpdateExternalMcpServerInput } from "@scuttle/contracts";
import { McpServerId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, matchRoute, readAndDecode } from "./httpHelpers.ts";
import { wantsGzipJsonResponse } from "./httpResponse.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import { cachedJsonResponse, ResponseCache } from "./responseCache.ts";
import * as ExternalMcpService from "./services/ExternalMcpService.ts";
import { searchThreadsInDb } from "./services/threadSearch.ts";

const { respond, respondEmpty } = makeResponders((err) =>
  jsonError(err.message, err instanceof ExternalMcpService.ExternalMcpError ? err.httpStatus : 400),
);

export const handleExternalMcpAndSearchRequest = (
  request: Request,
  url: URL,
): Effect.Effect<
  Response | null,
  never,
  ExternalMcpService.ExternalMcpService | ResponseCache | Sqlite.SqliteDatabase
> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    if (method === "GET" && pathname === "/api/threads/search") {
      const { db } = yield* Sqlite.SqliteDatabase;
      const cache = yield* ResponseCache;
      const query = url.searchParams.get("q") ?? "";
      const projectId = url.searchParams.get("projectId") ?? undefined;
      const limitRaw = url.searchParams.get("limit");
      const limit =
        limitRaw !== null && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : undefined;
      return yield* cachedJsonResponse(
        cache,
        `${pathname}${url.search}`,
        Effect.sync(() =>
          Response.json(
            searchThreadsInDb(db, query, {
              ...omitUndefined({ projectId: projectId || undefined, limit }),
            }),
          ),
        ),
        { gzip: wantsGzipJsonResponse(request, url), live: { kind: "none" } },
      );
    }

    if (method === "GET" && pathname === "/api/mcp-servers") {
      const svc = yield* ExternalMcpService.ExternalMcpService;
      const projectId = url.searchParams.get("projectId") ?? undefined;
      return Response.json(yield* svc.list(projectId));
    }

    if (method === "POST" && pathname === "/api/mcp-servers") {
      const svc = yield* ExternalMcpService.ExternalMcpService;
      return yield* respond(
        readAndDecode(request, CreateExternalMcpServerInput).pipe(
          Effect.flatMap((input) => svc.create(input)),
        ),
        201,
      );
    }

    const testMatch = matchRoute(pathname, /^\/api\/mcp-servers\/([^/]+)\/test$/);
    if (method === "POST" && testMatch !== null) {
      const svc = yield* ExternalMcpService.ExternalMcpService;
      return yield* respond(svc.testConnection(McpServerId.make(testMatch[0]!)));
    }

    const byId = matchRoute(pathname, /^\/api\/mcp-servers\/([^/]+)$/);
    if (byId !== null) {
      const svc = yield* ExternalMcpService.ExternalMcpService;
      const id = McpServerId.make(byId[0]!);
      if (method === "PATCH") {
        return yield* respond(
          readAndDecode(request, UpdateExternalMcpServerInput).pipe(
            Effect.flatMap((input) => svc.update(id, input)),
          ),
        );
      }
      if (method === "DELETE") {
        return yield* respondEmpty(svc.remove(id));
      }
    }

    return null;
  });
