import type { Project } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

export type NewThreadTarget =
  | { readonly kind: "project"; readonly project: Project }
  | { readonly kind: "scratch"; readonly project: Project | null };

export const codeProjects = (projects: ReadonlyArray<Project>): ReadonlyArray<Project> =>
  projects.filter((project) => !project.isScratch);

export const localScratchProject = (projects: ReadonlyArray<Project>): Project | null =>
  projects.find((project) => project.isScratch && project.environment === undefined) ?? null;

export const resolveNewThreadTarget = (input: {
  readonly projects: ReadonlyArray<Project>;
  readonly selectedProjectId: ProjectId | null;
  readonly scratchChosen: boolean;
}): NewThreadTarget => {
  const scratch = localScratchProject(input.projects);
  if (input.scratchChosen) return { kind: "scratch", project: scratch };

  const selected = input.projects.find((project) => project.id === input.selectedProjectId);
  if (selected?.isScratch === true) return { kind: "scratch", project: selected };
  if (selected !== undefined) return { kind: "project", project: selected };

  const first = codeProjects(input.projects)[0];
  return first === undefined
    ? { kind: "scratch", project: scratch }
    : { kind: "project", project: first };
};
