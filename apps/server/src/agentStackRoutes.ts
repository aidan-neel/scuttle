import {
  AddExternalSkillInput,
  CheckExternalSkillInput,
  ModelInstructionsProvider,
  UpdateExternalSkillInput,
  UpdateModelInstructionsInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  badRequest,
  jsonError,
  makeResponders,
  matchRoute,
  readAndDecode,
  readOptionalAndDecode,
} from "./httpHelpers.ts";
import { ModelInstructionsService } from "./services/agent/ModelInstructionsService.ts";
import { ExternalSkillError } from "./services/skills/externalSkillGit.ts";
import { ExternalSkillsService } from "./services/skills/ExternalSkillsService.ts";

export type AgentStackServices = ModelInstructionsService | ExternalSkillsService;

const STATUS_BY_REASON = {
  invalid: 400,
  "not-found": 404,
  conflict: 409,
  dirty: 409,
  "git-failed": 502,
} as const;

const externalSkill = makeResponders((error) =>
  jsonError(
    error.message,
    error instanceof ExternalSkillError ? STATUS_BY_REASON[error.reason] : 400,
  ),
);

const isProvider = Schema.is(ModelInstructionsProvider);

const handleModelInstructions = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const instructions = yield* ModelInstructionsService;
    if (url.pathname === "/api/model-instructions" && method === "GET") {
      return Response.json(yield* instructions.list());
    }

    const matched = matchRoute(url.pathname, /^\/api\/model-instructions\/([^/]+)(\/reset)?$/);
    if (matched === null) return null;
    const provider = matched[0];
    if (!isProvider(provider)) return jsonError("This provider has no model instructions.", 404);

    const isReset = url.pathname.endsWith("/reset");
    if (isReset && method === "POST") return Response.json(yield* instructions.reset(provider));
    if (isReset || method !== "PUT") return null;
    return yield* badRequest.respond(
      readAndDecode(request, UpdateModelInstructionsInput).pipe(
        Effect.flatMap((input) => instructions.update(provider, input)),
      ),
    );
  });

const handleExternalSkills = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const skills = yield* ExternalSkillsService;
    if (url.pathname === "/api/external-skills") {
      if (method === "GET") return Response.json(yield* skills.list());
      if (method !== "POST") return null;
      return yield* externalSkill.respond(
        readAndDecode(request, AddExternalSkillInput).pipe(
          Effect.flatMap((input) => skills.add(input)),
        ),
        201,
      );
    }

    const updateMatch = matchRoute(url.pathname, /^\/api\/external-skills\/([^/]+)\/update$/);
    if (updateMatch !== null && method === "POST") {
      return yield* externalSkill.respond(
        readOptionalAndDecode(request, CheckExternalSkillInput, {}).pipe(
          Effect.flatMap((input) => skills.check(updateMatch[0]!, input)),
        ),
      );
    }

    const skillMatch = matchRoute(url.pathname, /^\/api\/external-skills\/([^/]+)$/);
    if (skillMatch === null) return null;
    const id = skillMatch[0]!;
    if (method === "PATCH") {
      return yield* externalSkill.respond(
        readAndDecode(request, UpdateExternalSkillInput).pipe(
          Effect.flatMap((input) => skills.update(id, input)),
        ),
      );
    }
    if (method === "DELETE") {
      const force = url.searchParams.get("force") === "true";
      return yield* externalSkill.respond(skills.remove(id, { force }));
    }
    return null;
  });

export const handleAgentStackApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, AgentStackServices> =>
  url.pathname.startsWith("/api/external-skills")
    ? handleExternalSkills(request, url)
    : handleModelInstructions(request, url);
