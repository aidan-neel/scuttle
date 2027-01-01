import type {
  ApplyModelStackPresetInput,
  ApplyModelStackPresetResult,
  ModelStackPresets,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as EventBus from "../EventBus.ts";
import * as ProviderService from "../ProviderService.ts";
import { UsageLimitService } from "../UsageLimitService.ts";
import { buildModelStackPresets } from "./presets.ts";
import { readAppliedPreset, restoreBeforePreset, writePreset } from "./presetStore.ts";

export class NoPresetAccounts extends Schema.TaggedError<NoPresetAccounts>()("NoPresetAccounts", {
  message: Schema.String,
}) {}

export class ModelStackPresetService extends Context.Service<
  ModelStackPresetService,
  {
    readonly list: () => Effect.Effect<ModelStackPresets>;
    readonly change: (
      input: ApplyModelStackPresetInput,
    ) => Effect.Effect<ApplyModelStackPresetResult, NoPresetAccounts>;
  }
>()("scuttle/server/ModelStackPresetService") {}

const make = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const eventBus = yield* EventBus.EventBus;
  const providers = yield* ProviderService.ProviderService;
  const usageLimits = yield* UsageLimitService;

  const list = Effect.fn("ModelStackPresetService.list")(function* () {
    const snapshots = yield* providers.listSnapshots();
    const limits = yield* usageLimits.cached();
    const applied = readAppliedPreset(db);
    return {
      presets: buildModelStackPresets(snapshots, limits),
      applied,
      canRestore: applied !== null,
    } satisfies ModelStackPresets;
  });

  const change = Effect.fn("ModelStackPresetService.change")(function* (
    input: ApplyModelStackPresetInput,
  ) {
    const before = yield* list();
    const preview =
      input.kind === "apply" ? before.presets.find((entry) => entry.id === input.preset) : null;
    if (preview === undefined)
      return yield* new NoPresetAccounts({ message: "Connect a provider first." });
    const modelTiers = preview
      ? writePreset(db, preview.id, preview.config)
      : restoreBeforePreset(db);
    yield* eventBus.publish({ kind: "modelTiers.updated", modelTiers });
    return { modelTiers, presets: yield* list() };
  });

  return { list, change };
});

export const layer = Layer.effect(ModelStackPresetService, make);
