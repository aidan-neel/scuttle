import {
  type ApplyModelStackPresetInput,
  ApplyModelStackPresetResult,
  type ModelTierConfig,
  type ModelTierScope,
  ModelStackPresets,
  type ScopedModelTierConfigs,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { decodeModelTiers } from "./apiDecoders.ts";
import { lazyDecode, putJson, requestJsonSync } from "./httpHelpers.ts";

const decodePresets = lazyDecode(ModelStackPresets);
const decodeApplied = lazyDecode(ApplyModelStackPresetResult);

export interface ScuttleModelStackApi {
  readonly getTiers: () => Promise<ScopedModelTierConfigs>;
  readonly updateTiers: (
    scope: ModelTierScope,
    config: ModelTierConfig,
  ) => Promise<ScopedModelTierConfigs>;
  readonly setEnabled: (enabled: boolean) => Promise<ScopedModelTierConfigs>;
  readonly getPresets: () => Promise<ModelStackPresets>;
  readonly changePreset: (
    input: ApplyModelStackPresetInput,
  ) => Promise<ApplyModelStackPresetResult>;
}

export const createScuttleModelStackApi = (baseUrl?: string): ScuttleModelStackApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));

  return {
    getTiers: () => json("/api/model-tiers", undefined, decodeModelTiers),
    updateTiers: (scope, config) =>
      json("/api/model-tiers", putJson({ scope, config }), decodeModelTiers),
    setEnabled: (enabled) =>
      json("/api/model-tiers/enabled", putJson({ enabled }), decodeModelTiers),
    getPresets: () => json("/api/model-stack/presets", undefined, decodePresets),
    changePreset: (input) => json("/api/model-stack/presets", putJson(input), decodeApplied),
  };
};
