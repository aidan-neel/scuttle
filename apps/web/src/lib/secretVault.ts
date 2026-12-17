import { describeApiError, resourceValue } from "@scuttle/client-runtime";
import type { SavedSecretSummary } from "@scuttle/contracts";
import { getPlatformApi } from "./platformEvents.ts";
import { createResourceCache, useResource } from "./resourceCache.ts";
import { perWorkspace, useWorkspaceTarget } from "./workspaceScope.ts";

const vaultCache = perWorkspace((target) =>
  createResourceCache<ReadonlyArray<SavedSecretSummary>>({
    fetch: async () => (await getPlatformApi(target)).listSavedSecrets(),
    describeError: (error) => describeApiError(error, "Could not load saved secrets."),
  }),
);

export function useSecretVault() {
  const target = useWorkspaceTarget();
  const cache = vaultCache(target);
  const state = useResource(cache, "vault");

  return {
    entries: resourceValue(state),
    error: state.kind === "failed" || state.kind === "ready" ? state.error : null,
    refresh: () => {
      cache.invalidate("vault");
      cache.refresh("vault");
    },
  };
}
