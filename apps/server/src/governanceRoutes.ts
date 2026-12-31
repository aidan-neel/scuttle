import { UpdateGovernanceSettings } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { badRequest, readAndDecode } from "./httpHelpers.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import {
  readGovernanceSettings,
  updateGovernanceSettings,
} from "./services/governance/governanceStore.ts";

export const handleGovernance = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (url.pathname !== "/api/governance") return null;
    const { db } = yield* Sqlite.SqliteDatabase;
    if (request.method === "GET") return Response.json(readGovernanceSettings(db));
    if (request.method !== "PATCH") return null;
    return yield* badRequest.respond(
      readAndDecode(request, UpdateGovernanceSettings).pipe(
        Effect.map((update) => updateGovernanceSettings(db, update)),
      ),
    );
  });
