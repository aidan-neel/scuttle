import type { Project } from "@scuttle/contracts";

export const isScratchProjectId = (projects: ReadonlyArray<Project>, projectId: string): boolean =>
  projects.some((project) => project.id === projectId && project.isScratch);

export const threadProjectMark = (
  projects: ReadonlyArray<Project>,
  thread: { readonly projectId: string; readonly projectName: string },
): Pick<Project, "name" | "isScratch"> => ({
  name: thread.projectName,
  isScratch: isScratchProjectId(projects, thread.projectId),
});
