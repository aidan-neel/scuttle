import { UpdateGovernanceSettings } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { badRequest, jsonError, readAndDecode } from "./httpHelpers.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import {
  readGovernanceSettings,
  updateGovernanceSettings,
} from "./services/governance/governanceStore.ts";
import { readHandledApprovals } from "./services/governance/handledApprovals.ts";
import { readRunStatus } from "./services/governance/runBudget.ts";
import { readThreadById } from "./services/threadStore.ts";

const RUN_PATH = /^\/api\/governance\/runs\/([\w-]+)$/;

export const handleGovernance = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const runId = RUN_PATH.exec(url.pathname)?.[1];
    if (runId !== undefined) {
      if (request.method !== "GET") return null;
      const thread = readThreadById(db, runId);
      if (!thread) return jsonError(`Thread "${runId}" was not found.`, 404);
      return Response.json(readRunStatus(db, thread.id));
    }
    if (url.pathname === "/api/governance/handled") {
      return request.method === "GET" ? Response.json(readHandledApprovals(db)) : null;
    }
    if (url.pathname !== "/api/governance") return null;
    if (request.method === "GET") return Response.json(readGovernanceSettings(db));
    if (request.method !== "PATCH") return null;
    return yield* badRequest.respond(
      readAndDecode(request, UpdateGovernanceSettings).pipe(
        Effect.map((update) => updateGovernanceSettings(db, update)),
      ),
    );
  });
