import { describeApiError } from "@scuttle/client-runtime";
import type { PrCheckItem, PrCheckStatus, PrCommentItem } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getPlatformApi } from "@/lib/platformEvents.ts";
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

const activityCache = new Map<string, PrActivity>();

const cachedState = (key: string): PrActivityState => {
  const cached = activityCache.get(key);
  return cached === undefined ? { kind: "loading" } : { kind: "ready", activity: cached };
};

export function usePrActivity(entry: PullRequestEntry) {
  const [state, setState] = useState<PrActivityState>(() => cachedState(entry.key));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState(cachedState(entry.key));
    void getPlatformApi()
      .then((api) => api.readPr({ projectId: entry.projectId, number: entry.pull.number }))
      .then((snapshot) => {
        const activity = {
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
        activityCache.set(entry.key, activity);
        if (active) setState({ kind: "ready", activity });
      })
      .catch((error: unknown) => {
        if (!active || activityCache.has(entry.key)) return;
        setState({ kind: "error", message: describeApiError(error, "Could not load checks.") });
      });
    return () => {
      active = false;
    };
  }, [entry.key, attempt]);

  return { state, retry: () => setAttempt((value) => value + 1) };
}
