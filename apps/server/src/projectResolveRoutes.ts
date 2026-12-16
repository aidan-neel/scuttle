import { ResolveProjectInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { badRequest, readAndDecode } from "./httpHelpers.ts";
import { resolveProject } from "./services/projectResolve.ts";
import type * as ProjectService from "./services/ProjectService.ts";

export const handleProjectResolveApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ProjectService.ProjectService> =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "POST" || url.pathname !== "/api/projects/resolve") {
      return null;
    }
    return yield* badRequest.respond(
      readAndDecode(request, ResolveProjectInput).pipe(
        Effect.flatMap((input) => resolveProject(input.target)),
      ),
    );
  });
