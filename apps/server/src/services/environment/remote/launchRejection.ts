import type { EnvironmentBinding, ProjectTarget, ResolveProjectResult } from "@scuttle/contracts";

const MAX_LISTED_PROJECTS = 8;

const describeTarget = (target: ProjectTarget): string => {
  switch (target.kind) {
    case "git-remote":
      return target.cloudProjectId
        ? `no project for this repo (${target.cloudProjectId})`
        : "no way to match this repo, because it has no Git origin";
    case "id":
      return `no project with the ID "${target.projectId}"`;
    case "cwd":
      return `no project at ${target.cwd}`;
    case "scratch":
      return "no usable scratch folder";
  }
};

/** Tells a lead why its worker had no project on the linked machine, and what it can do next. */
export const missingProjectMessage = (
  environment: EnvironmentBinding,
  target: ProjectTarget,
  { projects, omittedCount }: Extract<ResolveProjectResult, { kind: "unresolved" }>,
): string => {
  const listed = projects.slice(0, MAX_LISTED_PROJECTS);
  const hidden = projects.length - listed.length + omittedCount;
  const more = hidden > 0 ? `, and ${hidden} more` : "";
  const existing =
    listed.length === 0
      ? "It has no projects yet."
      : `Its projects: ${listed.map(({ name, id }) => `${name} (projectId ${id})`).join(", ")}${more}.`;
  const reuse = listed.length === 0 ? "" : " Or pass the projectId of a project it has.";
  const next =
    target.kind === "scratch"
      ? `Open Scuttle on ${environment.name} and check its No project folder.`
      : `If the task does not need the repo, delegate again with scratch: true, runtime "local", and no branch or projectId. If it does, clone the repo on ${environment.name} and add it there as a project first.${reuse}`;

  return `No worker started: ${environment.name} has ${describeTarget(target)}. ${existing} ${next}`;
};
