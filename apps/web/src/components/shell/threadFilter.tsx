import type { ProjectId } from "@scuttle/shared/ids";
import { createContext, type ReactNode, use, useState } from "react";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

interface ThreadFilterState {
  readonly projectId: ProjectId | null;
  readonly setProjectId: (projectId: ProjectId | null) => void;
}

const ThreadFilterContext = createContext<ThreadFilterState | null>(null);

export function ThreadFilterProvider({ children }: { readonly children: ReactNode }) {
  const [projectId, setProjectId] = useState<ProjectId | null>(null);

  return <ThreadFilterContext value={{ projectId, setProjectId }}>{children}</ThreadFilterContext>;
}

// The sidebar's thread filter, shared so a bot page can set it too. A removed project clears it.
export function useThreadFilter(): ThreadFilterState {
  const filter = use(ThreadFilterContext);
  const projects = useWorkspaceSelector((s) => s.projects);
  if (filter === null) {
    throw new Error(
      "useThreadFilter needs a <ThreadFilterProvider> above it, as the root route has.",
    );
  }
  const projectId = projects.some((project) => project.id === filter.projectId)
    ? filter.projectId
    : null;

  return { projectId, setProjectId: filter.setProjectId };
}
