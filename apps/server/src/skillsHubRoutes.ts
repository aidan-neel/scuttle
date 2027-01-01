import {
  SaveSkillFileInput,
  SyncSkillsHubInput,
  UpdateSkillsHubConfigInput,
  UpdateStandardsSyncInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, matchRoute, readAndDecode } from "./httpHelpers.ts";
import { SkillsHubError } from "./services/skills/skillsHubError.ts";
import * as SkillsHubService from "./services/skills/SkillsHubService.ts";

const STATUS_BY_REASON = {
  invalid: 400,
  "not-found": 404,
  "sync-failed": 502,
} as const;

const { respond } = makeResponders((error) =>
  jsonError(error.message, error instanceof SkillsHubError ? STATUS_BY_REASON[error.reason] : 400),
);

export const handleSkillsHubApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, SkillsHubService.SkillsHubService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const { pathname } = url;

    if (pathname === "/api/skills-hub/status" && method === "GET") {
      const hub = yield* SkillsHubService.SkillsHubService;
      return Response.json(yield* hub.getStatus());
    }

    if (pathname === "/api/skills-hub/bundle" && method === "GET") {
      const hub = yield* SkillsHubService.SkillsHubService;
      return Response.json(yield* hub.getBundle());
    }

    if (pathname === "/api/skills-hub/invocations" && method === "GET") {
      const hub = yield* SkillsHubService.SkillsHubService;
      return Response.json(yield* hub.getInvocations());
    }

    if (pathname === "/api/skills-hub/config" && method === "PUT") {
      const hub = yield* SkillsHubService.SkillsHubService;
      return yield* respond(
        readAndDecode(request, UpdateSkillsHubConfigInput).pipe(
          Effect.flatMap((input) => hub.updateConfig(input)),
        ),
      );
    }

    if (pathname === "/api/skills-hub/sync" && method === "POST") {
      const hub = yield* SkillsHubService.SkillsHubService;
      return yield* respond(
        readAndDecode(request, SyncSkillsHubInput).pipe(
          Effect.catch(() => Effect.succeed({} as typeof SyncSkillsHubInput.Type)),
          Effect.flatMap((input) => hub.sync(input)),
        ),
      );
    }

    if (pathname === "/api/skills-hub/sync-harnesses" && method === "POST") {
      const hub = yield* SkillsHubService.SkillsHubService;
      return Response.json(yield* hub.syncHarnesses());
    }

    if (pathname === "/api/skills-hub/standards-sync" && method === "PUT") {
      const hub = yield* SkillsHubService.SkillsHubService;
      return yield* respond(
        readAndDecode(request, UpdateStandardsSyncInput).pipe(
          Effect.flatMap((input) => hub.updateStandardsSync(input)),
        ),
      );
    }

    if (pathname === "/api/skills-hub/editor-thread" && method === "POST") {
      const hub = yield* SkillsHubService.SkillsHubService;
      return yield* respond(hub.ensureEditorSession());
    }

    const skillRaw = matchRoute(pathname, /^\/api\/skills\/([^/]+)\/raw$/);
    if (skillRaw !== null && method === "GET") {
      const hub = yield* SkillsHubService.SkillsHubService;
      const skillId = skillRaw[0]!;
      const fileParam = url.searchParams.get("file") ?? undefined;
      return yield* respond(hub.getRawSkillFile(skillId, fileParam));
    }

    const skillWrite = matchRoute(pathname, /^\/api\/skills\/([^/]+)$/);
    if (skillWrite !== null && method === "PUT") {
      const hub = yield* SkillsHubService.SkillsHubService;
      const skillId = skillWrite[0]!;
      return yield* respond(
        readAndDecode(request, SaveSkillFileInput).pipe(
          Effect.flatMap((input) => hub.saveSkillFile(skillId, input)),
        ),
      );
    }

    if (skillWrite !== null && method === "DELETE") {
      const hub = yield* SkillsHubService.SkillsHubService;
      const skillId = skillWrite[0]!;
      return yield* respond(hub.deleteSkill(skillId));
    }

    return null;
  });
