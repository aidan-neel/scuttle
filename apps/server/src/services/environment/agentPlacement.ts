import type { EnvironmentBinding, Project } from "@scuttle/contracts";

/** Why a bot can't run on the chosen machine, or null when it can. */
export const agentPlacementProblem = (
  project: Project,
  environment: EnvironmentBinding | null | undefined,
): string | null =>
  environment === null && project.environment !== undefined
    ? `${project.name} lives on ${project.environment.name}, so its bots run there too. Pick ${project.environment.name}, or add the folder on This machine.`
    : null;
