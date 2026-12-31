import type { PendingApproval, Thread, ThreadDetail } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { useWorkspaceActions } from "@/lib/workspace.tsx";

const MAX_KEPT = 200;

/** Requests already read. An approval id never changes meaning, so a return to Work is instant. */
const known = new Map<string, PendingApproval>();

const keep = (approval: PendingApproval) => {
  known.set(approval.id, approval);
  const oldest = known.keys().next();
  if (known.size > MAX_KEPT && oldest.done !== true) known.delete(oldest.value);
};

const findApproval = (detail: ThreadDetail, approvalId: string): PendingApproval | undefined =>
  detail.turns
    .toReversed()
    .flatMap((turn) => turn.approvals)
    .find((approval) => approval.id === approvalId);

const waitingAsks = (threads: ReadonlyArray<Thread>) =>
  threads.flatMap((thread) =>
    thread.settledAt === undefined && thread.status.kind === "needs-input"
      ? [{ threadId: thread.id, approvalId: thread.status.approvalId }]
      : [],
  );

/** Reads the request behind every waiting thread once, without keeping its transcript loaded. */
export function usePendingAsks(
  threads: ReadonlyArray<Thread>,
): ReadonlyMap<string, PendingApproval> {
  const { loadThreadDetail } = useWorkspaceActions();
  const [asks, setAsks] = useState<ReadonlyMap<string, PendingApproval>>(() => new Map(known));
  const waiting = waitingAsks(threads);
  const signature = waiting.map((ask) => `${ask.threadId}:${ask.approvalId}`).join(",");

  useEffect(() => {
    let active = true;
    const read = async (threadId: string, approvalId: string) => {
      const cached = findApproval(await loadThreadDetail(threadId), approvalId);
      const approval =
        cached ?? findApproval(await loadThreadDetail(threadId, { force: true }), approvalId);
      if (approval === undefined) return;
      keep(approval);
      if (active) setAsks(new Map(known));
    };
    for (const { threadId, approvalId } of waiting) {
      if (!known.has(approvalId)) void read(threadId, approvalId).catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [signature, loadThreadDetail]);

  return asks;
}
