import { useEffect, useState } from "react";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { describeWaitingOn, resolveWaitingOn, type WaitingOn } from "./waitingOn.ts";

export function useWaitingOn(thread: Thread, turns: ReadonlyArray<ThreadTurn>): WaitingOn | null {
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const { loadDelegationLinks } = useWorkspaceActions();

  useEffect(() => {
    void loadDelegationLinks();
  }, [syncEpoch, loadDelegationLinks]);

  return resolveWaitingOn({ thread, turns, links });
}

export function WaitingAnnouncement({ waiting }: { readonly waiting: WaitingOn | null }) {
  const [announced, setAnnounced] = useState<string | null>(null);
  if (waiting === null && announced !== null) setAnnounced(null);
  if (waiting !== null && announced === null) setAnnounced(describeWaitingOn(waiting));
  return (
    <p role="status" className="sr-only">
      {announced}
    </p>
  );
}
