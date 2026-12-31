import { describeApiError, readWorktreeSlots, resourceValue } from "@scuttle/client-runtime";
import type { WorktreeSlot } from "@scuttle/contracts";
import { type ReactNode, useEffect } from "react";
import { worktreeThreads } from "@/components/reviews/reviewThread.ts";
import { useReviews, useReviewStore } from "@/components/reviews/useReviews.ts";
import {
  createResourceCache,
  pollWhileVisible,
  type ResourceCache,
  useResourceEntries,
} from "@/lib/resourceCache.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { perWorkspace, targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { latestReviews, slotFor, workProof } from "./workFacts.ts";
import { WorkSourcesContext } from "./workSources.ts";

const REFRESH_MS = 30_000;

const slotsFor = perWorkspace((target) =>
  createResourceCache<ReadonlyArray<WorktreeSlot>>({
    fetch: async (projectId) => readWorktreeSlots(projectId, await targetBaseUrl(target)),
    describeError: (error) => describeApiError(error, "Could not load worktree slots."),
  }),
);

/** Reads every key while the page is on screen. Ids hold no spaces, so a joined list compares by value. */
function useResources<V>(cache: ResourceCache<V>, keys: ReadonlyArray<string>) {
  const joined = keys.toSorted().join(" ");

  useEffect(() => {
    if (joined === "") return;
    const refresh = () => {
      for (const key of joined.split(" ")) cache.refreshIfStale(key, REFRESH_MS / 2);
    };
    refresh();
    return pollWhileVisible(refresh, REFRESH_MS, refresh);
  }, [cache, joined]);

  return useResourceEntries(cache);
}

export function WorkSourcesProvider({ children }: { readonly children: ReactNode }) {
  const threads = useWorkspaceSelector((s) => s.threads);
  const reviews = useReviews();
  const latest = latestReviews(threads, reviews.kind === "ready" ? reviews.value : []);
  const owned = worktreeThreads(threads);
  const slots = useResources(slotsFor(useWorkspaceTarget()), [
    ...new Set(owned.map((thread) => thread.projectId)),
  ]);
  const proofs = useResources(useReviewStore().proofs, [
    ...new Set([...latest.values()].map((review) => review.id)),
  ]);

  return (
    <WorkSourcesContext
      value={{
        slotOf: (threadId) => {
          const thread = owned.find(({ id }) => id === threadId);
          const held = thread === undefined ? undefined : slots.get(thread.projectId);
          return slotFor(thread, (held && resourceValue(held)) ?? []);
        },
        proofOf: (threadId) => {
          const review = latest.get(threadId);
          const proof = review === undefined ? undefined : proofs.get(review.id);
          return workProof(proof && resourceValue(proof));
        },
      }}
    >
      {children}
    </WorkSourcesContext>
  );
}
