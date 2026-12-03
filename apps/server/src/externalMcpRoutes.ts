import { omitUndefined } from "@scuttle/shared/object";
import { CreateExternalMcpServerInput, UpdateExternalMcpServerInput } from "@scuttle/contracts";
import { McpServerId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, matchRoute, readAndDecode } from "./httpHelpers.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import * as ExternalMcpService from "./services/ExternalMcpService.ts";
import { searchThreadsInDb } from "./services/threadSearch.ts";

export const handleExternalMcpAndSearchRequest = (
  request: Request,
  url: URL,
): Effect.Effect<
  Response | null,
  never,
  ExternalMcpService.ExternalMcpService | Sqlite.SqliteDatabase
> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    if (method === "GET" && pathname === "/api/threads/search") {
      const { db } = yield* Sqlite.SqliteDatabase;
      const query = url.searchParams.get("q") ?? "";
      const projectId = url.searchParams.get("projectId") ?? undefined;
      const limitRaw = url.searchParams.get("limit");
      const limit =
        limitRaw !== null && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : undefined;
      return Response.json(
        searchThreadsInDb(db, query, {
          ...omitUndefined({ projectId: projectId || undefined, limit }),
        }),
      );
    }

    if (method === "GET" && pathname === "/api/mcp-servers") {
      const svc = yield* ExternalMcpService.ExternalMcpService;
      const projectId = url.searchParams.get("projectId") ?? undefined;
      return Response.json(yield* svc.list(projectId));
    }

    if (method === "POST" && pathname === "/api/mcp-servers") {
      const svc = yield* ExternalMcpService.ExternalMcpService;
      return yield* readAndDecode(request, CreateExternalMcpServerInput).pipe(
        Effect.flatMap((input) => svc.create(input)),
        Effect.map((created) => Response.json(created, { status: 201 })),
        Effect.catch((err) =>
          Effect.succeed(
            jsonError(
              err.message,
              err instanceof ExternalMcpService.ExternalMcpError ? err.httpStatus : 400,
            ),
          ),
        ),
      );
    }

    const testMatch = matchRoute(pathname, /^\/api\/mcp-servers\/([^/]+)\/test$/);
    if (method === "POST" && testMatch !== null) {
      const svc = yield* ExternalMcpService.ExternalMcpService;
      return yield* svc.testConnection(McpServerId.make(testMatch[0]!)).pipe(
        Effect.map((result) => Response.json(result)),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, err.httpStatus))),
      );
    }

    const byId = matchRoute(pathname, /^\/api\/mcp-servers\/([^/]+)$/);
    if (byId !== null) {
      const svc = yield* ExternalMcpService.ExternalMcpService;
      const id = McpServerId.make(byId[0]!);
      if (method === "PATCH") {
        return yield* readAndDecode(request, UpdateExternalMcpServerInput).pipe(
          Effect.flatMap((input) => svc.update(id, input)),
          Effect.map((updated) => Response.json(updated)),
          Effect.catch((err) =>
            Effect.succeed(
              jsonError(
                err.message,
                err instanceof ExternalMcpService.ExternalMcpError ? err.httpStatus : 400,
              ),
            ),
          ),
        );
      }
      if (method === "DELETE") {
        return yield* svc.remove(id).pipe(
          Effect.map(() => new Response(null, { status: 204 })),
          Effect.catch((err) => Effect.succeed(jsonError(err.message, err.httpStatus))),
        );
      }
    }

    return null;
  });
