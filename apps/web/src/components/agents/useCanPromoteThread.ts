import type { Thread } from "@scuttle/contracts";
import { isScratchProjectId } from "@/lib/scratchProjects.ts";
import { collectDelegatedThreadIds, isAgentStarted } from "@/lib/sidebarThreads.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export function useCanPromoteThread(thread: Thread): boolean {
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const threadDelegations = useWorkspaceSelector((s) => s.threadDelegations);
  const projects = useWorkspaceSelector((s) => s.projects);

  return (
    !isAgentStarted(thread) &&
    !agentThreadIds.has(thread.id) &&
    !collectDelegatedThreadIds(links, agentWork, threadDelegations).has(thread.id) &&
    !isScratchProjectId(projects, thread.projectId)
  );
}
