import {
  createScuttleModelStackApi,
  describeApiError,
  resourceError,
  resourceValue,
  type ScuttleModelStackApi,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import type {
  ApplyModelStackPresetInput,
  ModelStackPresets,
  ModelTierConfig,
  ModelTierScope,
  ScopedModelTierConfigs,
} from "@scuttle/contracts";
import { subscribePlatformEvents } from "@/lib/platformEvents.ts";
import { createResourceCache, refetchLoaded, useResource } from "@/lib/resourceCache.ts";
import { perWorkspace, targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";

const KEY = "stack";
const FRESH_MS = 30_000;
const LOAD_FAILED = "Could not load the model stack.";

const createModelStackStore = (target: WorkspaceTarget) => {
  const withApi = async <A>(run: (api: ScuttleModelStackApi) => Promise<A>) =>
    run(createScuttleModelStackApi(await targetBaseUrl(target)));
  const describeError = (error: unknown) => describeApiError(error, LOAD_FAILED);

  const tiers = createResourceCache<ScopedModelTierConfigs>({
    fetch: () => withApi((api) => api.getTiers()),
    describeError,
  });
  const presets = createResourceCache<ModelStackPresets>({
    fetch: () => withApi((api) => api.getPresets()),
    describeError,
  });

  const applyTiers = (next: ScopedModelTierConfigs) => {
    tiers.patch(KEY, () => next);
    refetchLoaded(presets, KEY);
  };

  subscribePlatformEvents((event) => {
    if (event.kind === "modelTiers.updated") applyTiers(event.modelTiers);
    if (event.kind === "provider.updated") refetchLoaded(presets, KEY);
  }, target);

  return {
    tiers,
    presets,
    setEnabled: async (enabled: boolean) =>
      applyTiers(await withApi((api) => api.setEnabled(enabled))),
    updateTiers: async (scope: ModelTierScope, config: ModelTierConfig) =>
      applyTiers(await withApi((api) => api.updateTiers(scope, config))),
    changePreset: async (input: ApplyModelStackPresetInput) => {
      const result = await withApi((api) => api.changePreset(input));
      tiers.patch(KEY, () => result.modelTiers);
      presets.patch(KEY, () => result.presets);
    },
  };
};

type ModelStackStore = ReturnType<typeof createModelStackStore>;

const modelStackStoreFor = perWorkspace(createModelStackStore);

export const useModelStackStore = (): ModelStackStore => modelStackStoreFor(useWorkspaceTarget());

export type ModelStackState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string; readonly retry: () => void }
  | {
      readonly kind: "ready";
      readonly tiers: ScopedModelTierConfigs;
      readonly presets: ModelStackPresets;
    };

export function useModelStack(): ModelStackState {
  const store = useModelStackStore();
  const tiersState = useResource(store.tiers, KEY, { staleMs: FRESH_MS });
  const presetsState = useResource(store.presets, KEY, { staleMs: FRESH_MS });
  const tiers = resourceValue(tiersState);
  const presets = resourceValue(presetsState);
  if (tiers !== undefined && presets !== undefined) return { kind: "ready", tiers, presets };

  const message = resourceError(tiersState) ?? resourceError(presetsState);
  if (message === null) return { kind: "loading" };
  return {
    kind: "error",
    message,
    retry: () => {
      store.tiers.refresh(KEY);
      store.presets.refresh(KEY);
    },
  };
}
