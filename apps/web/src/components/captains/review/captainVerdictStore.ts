import {
  createCaptainApi,
  describeApiError,
  isResourceInFlight,
  resourceError,
  resourceValue,
  type ScuttleCaptainApi,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import type { HunkVerdict, UpsertHunkVerdictRequest } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import type { Loadable } from "@/components/reviews/useReviews.ts";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import { perWorkspace, targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";

const FRESH_MS = 30_000;

type VerdictApi = Pick<
  ScuttleCaptainApi,
  "listHunkVerdicts" | "upsertHunkVerdict" | "deleteHunkVerdict"
>;

type Verdicts = ReadonlyArray<HunkVerdict>;

const covers = (verdict: HunkVerdict, filePath: string, contentHash: string) =>
  verdict.filePath === filePath && verdict.contentHash === contentHash;

export const createVerdictStore = (getApi: () => Promise<VerdictApi>) => {
  const verdicts = createResourceCache<Verdicts>({
    fetch: async (key) => (await getApi()).listHunkVerdicts(ThreadId.make(key)),
    describeError: (error) => describeApiError(error, "Could not load saved verdicts."),
    maxEntries: 24,
  });

  /** A list requested before this write would put the old verdict back, so it is asked for again. */
  const write = (threadId: ThreadId, update: (current: Verdicts) => Verdicts) => {
    verdicts.patch(threadId, update);
    if (isResourceInFlight(verdicts.get(threadId))) verdicts.invalidate(threadId);
  };

  return {
    verdicts,
    save: async (threadId: ThreadId, request: UpsertHunkVerdictRequest): Promise<void> => {
      const saved = await (await getApi()).upsertHunkVerdict(threadId, request);
      write(threadId, (current) => [
        ...current.filter((item) => !covers(item, saved.filePath, saved.contentHash)),
        saved,
      ]);
    },
    remove: async (threadId: ThreadId, filePath: string, contentHash: string): Promise<void> => {
      await (await getApi()).deleteHunkVerdict(threadId, filePath, contentHash);
      write(threadId, (current) => current.filter((item) => !covers(item, filePath, contentHash)));
    },
  };
};

const verdictStoreFor = perWorkspace((target: WorkspaceTarget) =>
  createVerdictStore(async () => createCaptainApi(await targetBaseUrl(target))),
);

export interface CaptainHunkVerdicts {
  readonly state: Loadable<Verdicts>;
  readonly save: (request: UpsertHunkVerdictRequest) => Promise<void>;
  readonly remove: (filePath: string, contentHash: string) => Promise<void>;
}

/** Verdicts saved for a thread's hunks. They survive a reload and a rebase. */
export function useCaptainHunkVerdicts(threadId: ThreadId): CaptainHunkVerdicts {
  const store = verdictStoreFor(useWorkspaceTarget());
  const resource = useResource(store.verdicts, threadId, { staleMs: FRESH_MS });
  const value = resourceValue(resource);
  const error = resourceError(resource);

  return {
    state:
      value !== undefined
        ? { kind: "ready", value }
        : error === null
          ? { kind: "loading" }
          : { kind: "error", message: error, retry: () => store.verdicts.refresh(threadId) },
    save: (request) => store.save(threadId, request),
    remove: (filePath, contentHash) => store.remove(threadId, filePath, contentHash),
  };
}
