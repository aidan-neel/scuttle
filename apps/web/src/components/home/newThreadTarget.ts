import type { Agent, EnvironmentBinding, Project } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

export type HomeTargetOverride = "auto" | "master" | "project";

export const resolveHomeTargetMode = (
  defaultAgent: Agent | null,
  newThread: boolean,
  override: HomeTargetOverride,
) =>
  defaultAgent && (override === "master" || (override === "auto" && !newThread))
    ? "master-agent"
    : "new-thread";

export type NewThreadTarget =
  | { readonly kind: "project"; readonly project: Project }
  | { readonly kind: "scratch"; readonly project: Project | null };

/** The machine a new thread starts on: the one picked in the tray, or else the selected project's. */
export type EnvironmentPick =
  | { readonly kind: "follow-project" }
  | { readonly kind: "chosen"; readonly binding: EnvironmentBinding | null };

export const FOLLOW_PROJECT: EnvironmentPick = { kind: "follow-project" };

export const codeProjects = (projects: ReadonlyArray<Project>): ReadonlyArray<Project> =>
  projects.filter((project) => !project.isScratch);

/** Projects on one machine; `null` is this machine. */
export const projectsOn = (
  projects: ReadonlyArray<Project>,
  environment: EnvironmentBinding | null,
): ReadonlyArray<Project> =>
  projects.filter((project) => project.environment?.id === environment?.id);

export const scratchProjectOn = (
  projects: ReadonlyArray<Project>,
  environment: EnvironmentBinding | null,
): Project | null => projectsOn(projects, environment).find((project) => project.isScratch) ?? null;

export const newThreadEnvironment = (
  pick: EnvironmentPick,
  projects: ReadonlyArray<Project>,
  selectedProjectId: ProjectId | null,
): EnvironmentBinding | null => {
  if (pick.kind === "chosen") return pick.binding;

  return projects.find((project) => project.id === selectedProjectId)?.environment ?? null;
};

export const resolveNewThreadTarget = (input: {
  readonly projects: ReadonlyArray<Project>;
  readonly selectedProjectId: ProjectId | null;
  readonly scratchChosen: boolean;
}): NewThreadTarget => {
  const scratch = scratchProjectOn(input.projects, null);
  if (input.scratchChosen) return { kind: "scratch", project: scratch };

  const selected = input.projects.find((project) => project.id === input.selectedProjectId);
  if (selected?.isScratch === true) return { kind: "scratch", project: selected };
  if (selected !== undefined) return { kind: "project", project: selected };

  const first = codeProjects(input.projects)[0];
  return first === undefined
    ? { kind: "scratch", project: scratch }
    : { kind: "project", project: first };
};
