import { describeApiError, type Resource, resourceValue } from "@scuttle/client-runtime";
import type { PrCheckItem, PrCheckStatus, PrCommentItem } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import type { MergeFacts } from "./pullMergeState.ts";
import type { PullRequestEntry } from "./pullRequestGroups.ts";

export interface PrActivity {
  readonly checks: ReadonlyArray<PrCheckItem>;
  readonly comments: ReadonlyArray<PrCommentItem>;
  readonly merge: MergeFacts;
}

export type PrActivityState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly activity: PrActivity }
  | { readonly kind: "error"; readonly message: string };

const CHECK_ORDER: Record<PrCheckStatus, number> = {
  failed: 0,
  pending: 1,
  passed: 2,
  neutral: 3,
  skipped: 4,
};

const keyOf = (entry: PullRequestEntry) => `${entry.projectId}#${entry.pull.number}`;

const readRequest = (key: string) => {
  const split = key.lastIndexOf("#");

  return { projectId: ProjectId.make(key.slice(0, split)), number: Number(key.slice(split + 1)) };
};

const activityCache = createResourceCache<PrActivity>({
  fetch: async (key) => {
    const snapshot = await (await getPlatformApi()).readPr(readRequest(key));

    return {
      checks: snapshot.checks.toSorted((a, b) => CHECK_ORDER[a.status] - CHECK_ORDER[b.status]),
      comments: snapshot.comments.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)),
      merge: {
        state: snapshot.state,
        isDraft: snapshot.isDraft,
        mergeable: snapshot.mergeable,
        failedChecks: snapshot.failedChecks,
        pendingChecks: snapshot.pendingChecks,
        headSha: snapshot.headSha,
        baseBranch: snapshot.baseBranch,
      },
    };
  },
  describeError: (error) => describeApiError(error, "Could not load checks."),
  maxEntries: 32,
});

const toState = (resource: Resource<PrActivity>): PrActivityState => {
  const activity = resourceValue(resource);
  if (activity !== undefined) return { kind: "ready", activity };

  return resource.kind === "failed"
    ? { kind: "error", message: resource.error }
    : { kind: "loading" };
};

/** Starts a row's checks request on hover or focus so the detail pane opens with them in hand. */
export const warmPrActivity = (entry: PullRequestEntry) => {
  const key = keyOf(entry);
  if (resourceValue(activityCache.get(key)) === undefined) activityCache.refresh(key);
};

export function usePrActivity(entry: PullRequestEntry) {
  const key = keyOf(entry);
  const resource = useResource(activityCache, key);

  return { state: toState(resource), retry: () => activityCache.refresh(key) };
}
