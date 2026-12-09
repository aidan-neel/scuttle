import type { Thread } from "@scuttle/contracts";
import { collectDelegatedThreadIds } from "@/lib/sidebarThreads.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export function useCanPromoteThread(threadId: Thread["id"]): boolean {
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const threadDelegations = useWorkspaceSelector((s) => s.threadDelegations);

  return (
    !agentThreadIds.has(threadId) &&
    !collectDelegatedThreadIds(links, agentWork, threadDelegations).has(threadId)
  );
}
