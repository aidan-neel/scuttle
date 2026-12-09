import { createScuttleCrewApi, type ScuttleCrewApi } from "@scuttle/client-runtime";
import type { CrewApproval } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { resolveDesktopServerUrl } from "@/lib/desktopBridge.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { WorkspaceState } from "@/lib/workspaceReducer.ts";

const EMPTY: ReadonlyArray<CrewApproval> = [];

let pending: Promise<ScuttleCrewApi> | null = null;
let cacheKey = "";
const approvalsCache = new Map<string, ReadonlyArray<CrewApproval>>();

const getCrewApi = (): Promise<ScuttleCrewApi> => {
  pending ??= resolveDesktopServerUrl().then(createScuttleCrewApi);
  return pending;
};

const syncApprovalsCache = (epochKey: string) => {
  if (cacheKey === epochKey) return;
  cacheKey = epochKey;
  approvalsCache.clear();
};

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
  const epochKey = `${syncEpoch}:${waiting}`;
  syncApprovalsCache(epochKey);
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
    void getCrewApi()
      .then((api) => api.listCrewApprovals(threadId))
      .then(
        (approvals) => {
          if (cacheKey === epochKey) approvalsCache.set(threadId, approvals);
          if (active) setLoaded({ threadId, epochKey, approvals });
        },
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, [threadId, loading, waiting, syncEpoch, epochKey]);

  const approvals =
    loaded?.threadId === threadId && loaded.epochKey === epochKey
      ? loaded.approvals
      : (cached ?? EMPTY);
  const resolve = (approvalId: string) => {
    const next = approvals.filter((item) => item.approval.id !== approvalId);
    if (cacheKey === epochKey) approvalsCache.set(threadId, next);
    setLoaded({ threadId, epochKey, approvals: next });
  };

  return { approvals, resolve };
}
