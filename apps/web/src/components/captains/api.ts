import {
  createCaptainApi,
  createDriveApi,
  describeApiError,
  type Resource,
  resourceValue,
  type ScuttleCaptainApi,
  type ScuttleDriveApi,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import type { CaptainQuietRun, Folder, ServerPushEvent, ThreadAsk } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { subscribePlatformEvents } from "@/lib/platformEvents.ts";
import {
  createResourceCache,
  refetchLoaded,
  type ResourceCache,
  useResource,
} from "@/lib/resourceCache.ts";
import { perWorkspace, targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";

export type CaptainListEntry = Awaited<ReturnType<ScuttleCaptainApi["listCaptains"]>>[number];
export type NeedsYouCounts = Awaited<ReturnType<ScuttleCaptainApi["getNeedsYouCounts"]>>;

const ALL = "all";
const REFRESH_MS = 60_000;
const SETTLE_MS = 2_000;

export const captainApi = async (target: WorkspaceTarget): Promise<ScuttleCaptainApi> =>
  createCaptainApi(await targetBaseUrl(target));

export const driveApi = async (target: WorkspaceTarget): Promise<ScuttleDriveApi> =>
  createDriveApi(await targetBaseUrl(target));

const refetchAll = <V>(cache: ResourceCache<V>) => {
  for (const key of cache.entries().keys()) refetchLoaded(cache, key);
};

const resourcesFor = perWorkspace((target) => {
  const cache = <V>(
    fetch: (api: ScuttleCaptainApi, key: string) => Promise<V>,
    failure: string,
  ): ResourceCache<V> =>
    createResourceCache<V>({
      fetch: async (key) => fetch(await captainApi(target), key),
      describeError: (error) => describeApiError(error, failure),
    });

  const captains = cache<ReadonlyArray<CaptainListEntry>>(
    (api) => api.listCaptains(),
    "Could not load Captains.",
  );
  const folders = cache<ReadonlyArray<Folder>>(
    (api) => api.listFolders(),
    "Could not load folders.",
  );
  const needsYou = cache<NeedsYouCounts>(
    (api) => api.getNeedsYouCounts(),
    "Could not load Needs you.",
  );
  const pendingAsks = cache<ReadonlyArray<ThreadAsk>>(
    (api) => api.listGlobalPendingAsks(),
    "Could not load Needs you.",
  );
  const threadAsks = cache<ReadonlyArray<ThreadAsk>>(
    (api, key) => api.listThreadAsks(ThreadId.make(key), { includeCrew: true }),
    "Could not load questions.",
  );
  const quietRuns = cache<ReadonlyArray<CaptainQuietRun>>(
    (api, key) => api.listQuietRuns(ThreadId.make(key)),
    "Could not load quiet runs.",
  );

  const refreshCounts = () => {
    refetchLoaded(needsYou, ALL);
    refetchLoaded(captains, ALL);
  };
  const refreshAsks = () => {
    refreshCounts();
    refetchLoaded(pendingAsks, ALL);
    refetchAll(threadAsks);
  };

  // Turns upsert their thread many times a second, so count refreshes wait for a quiet moment.
  let countsTimer: ReturnType<typeof setTimeout> | undefined;
  const refreshCountsSoon = () => {
    countsTimer ??= setTimeout(() => {
      countsTimer = undefined;
      refreshCounts();
    }, SETTLE_MS);
  };

  const onEvent = (event: ServerPushEvent) => {
    switch (event.kind) {
      case "thread.asks.changed":
        return refreshAsks();
      case "thread.captain.changed":
        refetchLoaded(quietRuns, event.threadId);
        return refreshAsks();
      case "folders.changed":
        return refetchLoaded(folders, ALL);
      case "approval.updated":
      case "prWatch.updated":
      case "prWatch.deleted":
      case "thread.upserted":
      case "thread.deleted":
        return refreshCountsSoon();
      default:
        return undefined;
    }
  };
  subscribePlatformEvents(onEvent, target);

  return { captains, folders, needsYou, pendingAsks, threadAsks, quietRuns, refreshAsks };
});

const useCaptainResources = () => resourcesFor(useWorkspaceTarget());

export function useCaptainsList(): Resource<ReadonlyArray<CaptainListEntry>> {
  return useResource(useCaptainResources().captains, ALL, { refreshMs: REFRESH_MS });
}

export function useFoldersList(): Resource<ReadonlyArray<Folder>> {
  return useResource(useCaptainResources().folders, ALL);
}

/** Every ask on a thread and its Crew, whatever its status. */
export function useThreadAsks(threadId: ThreadId | null): Resource<ReadonlyArray<ThreadAsk>> {
  return useResource(useCaptainResources().threadAsks, threadId);
}

export function usePendingAsksList(): Resource<ReadonlyArray<ThreadAsk>> {
  return useResource(useCaptainResources().pendingAsks, ALL);
}

export function useQuietRuns(threadId: ThreadId | null): Resource<ReadonlyArray<CaptainQuietRun>> {
  return useResource(useCaptainResources().quietRuns, threadId);
}

/** The server's counts of asks, approvals, open pull requests and review findings. */
export function useNeedsYouSummary(): NeedsYouCounts | undefined {
  return resourceValue(useResource(useCaptainResources().needsYou, ALL, { refreshMs: REFRESH_MS }));
}

/** Runs one Captain API call, then refetches what it can have changed. */
export function useCaptainMutation() {
  const target = useWorkspaceTarget();
  const resources = resourcesFor(target);

  return async <A>(run: (api: ScuttleCaptainApi) => Promise<A>): Promise<A> => {
    const result = await run(await captainApi(target));
    resources.refreshAsks();
    refetchLoaded(resources.folders, ALL);
    return result;
  };
}
