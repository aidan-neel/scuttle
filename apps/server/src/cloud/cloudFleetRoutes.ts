import {
  CloudStateId,
  CloudThreadsQuery,
  strictParseOptions,
  SwapCloudEnvironmentRequest,
  UpdateCloudAgentRequest,
  UpdateCloudThreadRequest,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describeSchemaError } from "../httpHelpers.ts";
import { CloudFleetStateService } from "./CloudFleetStateService.ts";
import { cloudResponders, readStrict } from "./cloudRouteHelpers.ts";

const decodeId = (segment: string) =>
  Effect.try({
    try: () => decodeURIComponent(segment),
    catch: () => new Error("Invalid record ID. Use a URL-encoded ID."),
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(CloudStateId)),
    Effect.mapError(describeSchemaError),
  );

export const handleCloudFleetRequest = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const { method } = request;
    const { pathname } = url;
    const fleet = yield* CloudFleetStateService;
    const { respond, respondEmpty } = cloudResponders;

    if (method === "GET" && pathname === "/api/cloud/agents")
      return yield* respond(fleet.listCloudAgents());
    if (method === "GET" && pathname === "/api/cloud/threads") {
      const query = Schema.decodeUnknownEffect(CloudThreadsQuery)(
        Object.fromEntries(url.searchParams),
        strictParseOptions,
      );

      return yield* respond(
        query.pipe(Effect.mapError(describeSchemaError), Effect.flatMap(fleet.listCloudThreads)),
      );
    }
    if (method === "POST" && pathname === "/api/cloud/agents/sync")
      return yield* respond(fleet.syncCloudAgents());
    if (method === "POST" && pathname === "/api/cloud/threads/sync")
      return yield* respond(fleet.syncCloudThreads());
    if (method === "POST" && pathname === "/api/cloud/fleet/sync")
      return yield* respondEmpty(fleet.sync());

    const record = /^\/api\/cloud\/(agents|threads)\/([^/]+)$/.exec(pathname);
    const readsThread = method === "GET" && record?.[1] === "threads";
    if (record?.[2] && (readsThread || method === "PATCH" || method === "DELETE")) {
      const kind = record[1] === "agents" ? "agents" : "threads";
      const id = decodeId(record[2]);
      if (method === "GET" && kind === "threads")
        return yield* respond(id.pipe(Effect.flatMap(fleet.getCloudThreadDetail)));
      if (method === "DELETE")
        return yield* respondEmpty(
          id.pipe(
            Effect.flatMap((key) =>
              kind === "agents" ? fleet.deleteCloudAgent(key) : fleet.deleteCloudThread(key),
            ),
          ),
        );
      if (kind === "agents") {
        return yield* respond(
          Effect.gen(function* () {
            const key = yield* id;
            const body = yield* readStrict(request, UpdateCloudAgentRequest);

            return yield* fleet.updateCloudAgent(key, body);
          }),
        );
      }

      return yield* respond(
        Effect.gen(function* () {
          const key = yield* id;
          const body = yield* readStrict(request, UpdateCloudThreadRequest);

          return yield* fleet.updateCloudThread(key, body);
        }),
      );
    }

    const swap = /^\/api\/cloud\/(agents|threads)\/([^/]+)\/environment$/.exec(pathname);
    if (method !== "POST" || !swap?.[2]) return null;

    const id = decodeId(swap[2]);

    return yield* respond(
      Effect.gen(function* () {
        const key = yield* id;
        const body = yield* readStrict(request, SwapCloudEnvironmentRequest);

        return swap[1] === "agents"
          ? yield* fleet.swapAgentEnvironment(key, body)
          : yield* fleet.swapThreadEnvironment(key, body);
      }),
    );
  });
