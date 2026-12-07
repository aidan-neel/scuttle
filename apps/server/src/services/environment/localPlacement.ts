import type { EnvironmentBinding, Project } from "@scuttle/contracts";
import { isLocalDirectory } from "./localFolder.ts";

/**
 * Why a bot or thread can't run on This machine for a project on a linked machine, or null when
 * it can. Moving back here applies the same rule: the folder has to exist on this disk.
 */
export const localPlacementProblem = (
  project: Project,
  environment: EnvironmentBinding | null | undefined,
  hasLocalFolder: (path: string) => boolean = isLocalDirectory,
): string | null =>
  environment === null && project.environment !== undefined && !hasLocalFolder(project.path)
    ? `${project.name} lives on ${project.environment.name}, and ${project.path} doesn't exist on This machine. Pick ${project.environment.name}, or add the folder on This machine.`
    : null;
