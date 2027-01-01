import type {
  ModelInstructions,
  ModelInstructionsProvider,
  UpdateModelInstructionsInput,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sqlite from "../../persistence/Sqlite.ts";
import {
  listModelInstructions,
  resetModelInstructions,
  writeModelInstructions,
} from "./modelInstructionsStore.ts";

export class ModelInstructionsService extends Context.Service<
  ModelInstructionsService,
  {
    readonly list: () => Effect.Effect<ReadonlyArray<ModelInstructions>>;
    readonly update: (
      provider: ModelInstructionsProvider,
      input: UpdateModelInstructionsInput,
    ) => Effect.Effect<ModelInstructions>;
    readonly reset: (provider: ModelInstructionsProvider) => Effect.Effect<ModelInstructions>;
  }
>()("scuttle/server/ModelInstructionsService") {}

const make = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const now = () => new Date().toISOString();

  return ModelInstructionsService.of({
    list: () => Effect.sync(() => listModelInstructions(db)),
    update: (provider, input) =>
      Effect.sync(() => writeModelInstructions(db, provider, input, now())),
    reset: (provider) => Effect.sync(() => resetModelInstructions(db, provider, now())),
  });
});

export const layer = Layer.effect(ModelInstructionsService, make);
