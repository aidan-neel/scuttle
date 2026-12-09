import { createScuttleCrewApi, type ScuttleCrewApi } from "@scuttle/client-runtime";
import type { CrewApproval } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { resolveDesktopServerUrl } from "@/lib/desktopBridge.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { WorkspaceState } from "@/lib/workspaceReducer.ts";

const EMPTY: ReadonlyArray<CrewApproval> = [];

let pending: Promise<ScuttleCrewApi> | null = null;

const getCrewApi = (): Promise<ScuttleCrewApi> => {
  pending ??= resolveDesktopServerUrl().then(createScuttleCrewApi);
  return pending;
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
  const waiting = useWorkspaceSelector(waitingSignature);
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const [loaded, setLoaded] = useState<{
    readonly threadId: string;
    readonly approvals: ReadonlyArray<CrewApproval>;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void getCrewApi()
      .then((api) => api.listCrewApprovals(threadId))
      .then(
        (approvals) => {
          if (active) setLoaded({ threadId, approvals });
        },
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, [threadId, waiting, syncEpoch]);

  const approvals = loaded?.threadId === threadId ? loaded.approvals : EMPTY;
  const resolve = (approvalId: string) =>
    setLoaded((current) =>
      current === null
        ? current
        : {
            ...current,
            approvals: current.approvals.filter((item) => item.approval.id !== approvalId),
          },
    );

  return { approvals, resolve };
}
