import type { EnvironmentBinding, Project } from "@scuttle/contracts";
import type { AgentId, ProjectId } from "@scuttle/shared/ids";
import type { UnifiedAgentRow } from "@/lib/fleetSelectors.ts";

/** What Home sends to: the picker's choice, or `auto` until the user makes one. */
export type HomeTargetChoice =
  | { readonly kind: "auto" }
  | { readonly kind: "agent"; readonly agentId: AgentId }
  | { readonly kind: "project" };

export const AUTO_TARGET: HomeTargetChoice = { kind: "auto" };

export type OrchestratorRow = Extract<UnifiedAgentRow, { readonly kind: "live" }>;

/** The first one is Home's pick. This machine's lead, so a slow link can't change it mid-draft. */
export const orderedOrchestrators = (
  rows: ReadonlyArray<UnifiedAgentRow>,
): ReadonlyArray<OrchestratorRow> =>
  rows
    .flatMap((row) => (row.kind === "live" && row.agent.kind === "orchestrator" ? [row] : []))
    .toSorted(
      (a, b) =>
        Number(b.location === "local") - Number(a.location === "local") ||
        Number(b.agent.pinned) - Number(a.agent.pinned) ||
        a.agent.createdAt.localeCompare(b.agent.createdAt) ||
        a.agent.id.localeCompare(b.agent.id),
    );

/** The orchestrator Home messages, or `null` when it starts a new thread instead. A hidden one is only ever picked by hand. */
export const resolveHomeOrchestrator = (
  orchestrators: ReadonlyArray<OrchestratorRow>,
  newThread: boolean,
  choice: HomeTargetChoice,
  hiddenIds: ReadonlySet<string>,
): OrchestratorRow | null => {
  const automatic = newThread
    ? null
    : (orchestrators.find((row) => !hiddenIds.has(row.agent.id)) ?? null);
  switch (choice.kind) {
    case "project":
      return null;
    case "agent":
      return orchestrators.find((row) => row.agent.id === choice.agentId) ?? automatic;
    case "auto":
      return automatic;
  }
};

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
