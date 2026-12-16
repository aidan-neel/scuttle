import { createScuttleCrewApi } from "@scuttle/client-runtime";
import type { CrewApproval } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import {
  perWorkspace,
  targetBaseUrl,
  useWorkspaceTarget,
  scopedKey,
} from "@/lib/workspaceScope.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { WorkspaceState } from "@/lib/workspaceReducer.ts";

const EMPTY: ReadonlyArray<CrewApproval> = [];

const cacheFor = perWorkspace(() => ({
  epoch: "",
  entries: new Map<string, readonly CrewApproval[]>(),
}));

const signatures = new WeakMap<WorkspaceState["threads"], string>();

const waitingSignature = ({ threads }: WorkspaceState): string => {
  const cached = signatures.get(threads);
  if (cached !== undefined) return cached;

  const signature = threads
    .flatMap((thread) =>
      thread.status.kind === "needs-input" ? [`${thread.id}:${thread.status.approvalId}`] : [],
    )
    .join(",");
  signatures.set(threads, signature);

  return signature;
};

export function useCrewApprovals(threadId: string) {
  const loading = useWorkspaceSelector((s) => s.loading);
  const waiting = useWorkspaceSelector(waitingSignature);
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const target = useWorkspaceTarget();
  const epochKey = scopedKey(target, `${syncEpoch}:${waiting}`);
  const cache = cacheFor(target);
  const approvalsCache = cache.entries;
  if (cache.epoch !== epochKey) {
    cache.epoch = epochKey;
    approvalsCache.clear();
  }

  const cached = approvalsCache.get(threadId);
  const [loaded, setLoaded] = useState<{
    readonly threadId: string;
    readonly epochKey: string;
    readonly approvals: ReadonlyArray<CrewApproval>;
  } | null>(() => (cached === undefined ? null : { threadId, epochKey, approvals: cached }));

  useEffect(() => {
    if (!loading && waiting === "") {
      approvalsCache.set(threadId, EMPTY);
      setLoaded((current) =>
        current?.threadId === threadId &&
        current.epochKey === epochKey &&
        current.approvals === EMPTY
          ? current
          : { threadId, epochKey, approvals: EMPTY },
      );
      return;
    }

    const hit = approvalsCache.get(threadId);
    if (hit !== undefined) {
      setLoaded((current) =>
        current?.threadId === threadId && current.epochKey === epochKey && current.approvals === hit
          ? current
          : { threadId, epochKey, approvals: hit },
      );
      return;
    }

    let active = true;
    void targetBaseUrl(target)
      .then(createScuttleCrewApi)
      .then((api) => api.listCrewApprovals(threadId))
      .then(
        (approvals) => {
          if (cache.epoch === epochKey) approvalsCache.set(threadId, approvals);
          if (active) setLoaded({ threadId, epochKey, approvals });
        },
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, [threadId, loading, waiting, syncEpoch, epochKey, target, cache, approvalsCache]);

  const approvals =
    loaded?.threadId === threadId && loaded.epochKey === epochKey
      ? loaded.approvals
      : (cached ?? EMPTY);
  const resolve = (approvalId: string) => {
    const next = approvals.filter((item) => item.approval.id !== approvalId);
    if (cache.epoch === epochKey) approvalsCache.set(threadId, next);
    setLoaded({ threadId, epochKey, approvals: next });
  };

  return { approvals, resolve };
}
