import { ApplyModelStackPresetInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { ModelStackSyncService } from "./cloud/ModelStackSyncService.ts";
import { badRequest, readAndDecode } from "./httpHelpers.ts";
import { ModelStackPresetService } from "./services/modelStack/ModelStackPresetService.ts";

export const handleModelStackApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ModelStackPresetService> =>
  Effect.gen(function* () {
    if (url.pathname !== "/api/model-stack/presets") return null;
    const presets = yield* ModelStackPresetService;
    const method = request.method.toUpperCase();
    if (method === "GET") return Response.json(yield* presets.list());
    if (method !== "PUT") return null;

    const sync = yield* Effect.serviceOption(ModelStackSyncService);
    const pushGlobal =
      sync._tag === "Some"
        ? sync.value.pushGlobal().pipe(Effect.ignore, Effect.forkDetach)
        : Effect.void;
    return yield* badRequest.respond(
      readAndDecode(request, ApplyModelStackPresetInput).pipe(
        Effect.flatMap(presets.change),
        Effect.tap(() => pushGlobal),
      ),
    );
  });
