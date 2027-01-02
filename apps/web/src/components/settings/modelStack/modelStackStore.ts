import {
  createScuttleModelStackApi,
  describeApiError,
  resourceError,
  resourceValue,
  type ScuttleModelStackApi,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import type { ModelTierConfig, ModelTierScope, ScopedModelTierConfigs } from "@scuttle/contracts";
import { subscribePlatformEvents } from "@/lib/platformEvents.ts";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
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

  const applyTiers = (next: ScopedModelTierConfigs) => {
    tiers.patch(KEY, () => next);
  };

  subscribePlatformEvents((event) => {
    if (event.kind === "modelTiers.updated") applyTiers(event.modelTiers);
  }, target);

  return {
    tiers,
    setEnabled: async (enabled: boolean) =>
      applyTiers(await withApi((api) => api.setEnabled(enabled))),
    updateTiers: async (scope: ModelTierScope, config: ModelTierConfig) =>
      applyTiers(await withApi((api) => api.updateTiers(scope, config))),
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
    };

export function useModelStack(): ModelStackState {
  const store = useModelStackStore();
  const tiersState = useResource(store.tiers, KEY, { staleMs: FRESH_MS });
  const tiers = resourceValue(tiersState);
  if (tiers !== undefined) return { kind: "ready", tiers };

  const message = resourceError(tiersState);
  if (message === null) return { kind: "loading" };
  return {
    kind: "error",
    message,
    retry: () => {
      store.tiers.refresh(KEY);
    },
  };
}
