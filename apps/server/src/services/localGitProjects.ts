import type { Project, SanitizedGitRemote } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { readOriginRemote } from "../cloud/cloudProjectGit.ts";

export interface LocalGitProject {
  readonly project: Project;
  readonly remote: SanitizedGitRemote;
}

export const isLocalProject = (project: Project): boolean => project.environment === undefined;

export const scanLocalGitProjects = (
  projects: ReadonlyArray<Project>,
): Effect.Effect<ReadonlyArray<LocalGitProject>> =>
  Effect.gen(function* () {
    const candidates = projects.filter(
      (project) =>
        project.isGitRepo &&
        !project.isScratch &&
        isLocalProject(project) &&
        project.folderMissing === undefined,
    );
    const remotes = yield* Effect.forEach(candidates, (project) => readOriginRemote(project.path), {
      concurrency: 4,
    });

    return candidates.flatMap((project, index): ReadonlyArray<LocalGitProject> => {
      const remote = remotes[index];
      return remote == null ? [] : [{ project, remote }];
    });
  });
