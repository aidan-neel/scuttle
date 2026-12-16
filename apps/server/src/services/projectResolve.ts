import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  CloudProjectId,
  Project,
  ProjectCandidate,
  ProjectMatchSource,
  ProjectTarget,
  ProjectUnresolvedReason,
  ResolveProjectResult,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { expandHome } from "../providers/catalog.ts";
import { isLocalProject, type LocalGitProject, scanLocalGitProjects } from "./localGitProjects.ts";
import * as ProjectService from "./ProjectService.ts";

const MAX_UNRESOLVED_PROJECTS = 12;

type DirectoryState = "directory" | "file" | "missing";

const directoryState = (path: string): Effect.Effect<DirectoryState> =>
  Effect.promise(async () => {
    try {
      const stats = await NodeFS.promises.stat(path);
      return stats.isDirectory() ? "directory" : "file";
    } catch {
      return "missing";
    }
  });

const isWithin = (parent: string, child: string): boolean => {
  const relative = NodePath.relative(parent, child);
  return (
    relative.length === 0 ||
    (relative !== ".." &&
      !relative.startsWith(`..${NodePath.sep}`) &&
      !NodePath.isAbsolute(relative))
  );
};

const activityTime = (project: Project): number => {
  const parsed = Date.parse(project.lastActivityAt ?? project.updatedAt);
  return Number.isFinite(parsed) ? parsed : 0;
};

const byRecentActivity = (a: Project, b: Project): number => activityTime(b) - activityTime(a);

const normalizeCloudProjectId = (value: string): string => value.trim().toLowerCase();

const toCandidate = (
  project: Project,
  cloudProjectId: CloudProjectId | null,
): ProjectCandidate => ({
  id: project.id,
  name: project.name,
  path: project.path,
  defaultBranch: project.defaultBranch,
  cloudProjectId,
  isScratch: project.isScratch,
});

const resolved = (
  matchedBy: ProjectMatchSource,
  project: Project,
  cloudProjectId: CloudProjectId | null,
  alternatives: ReadonlyArray<ProjectCandidate> = [],
): ResolveProjectResult => ({
  kind: "resolved",
  matchedBy,
  project: toCandidate(project, cloudProjectId),
  alternatives: [...alternatives],
});

export const resolveProject = Effect.fn("ProjectResolve.resolve")(function* (
  target: ProjectTarget,
): Effect.fn.Return<ResolveProjectResult, never, ProjectService.ProjectService> {
  const service = yield* ProjectService.ProjectService;
  const all = yield* service.list();
  const localGit = yield* scanLocalGitProjects(all);
  const remoteByProjectId = new Map<string, CloudProjectId>(
    localGit.map((entry) => [entry.project.id, entry.remote.projectId]),
  );
  const cloudProjectIdOf = (project: Project): CloudProjectId | null =>
    remoteByProjectId.get(project.id) ?? null;
  const localProjects = all.filter((project) => isLocalProject(project) && !project.isScratch);
  const rankedLocalProjects = localProjects.toSorted(byRecentActivity);
  const candidateList = rankedLocalProjects
    .slice(0, MAX_UNRESOLVED_PROJECTS)
    .map((project) => toCandidate(project, cloudProjectIdOf(project)));
  const omittedCount = Math.max(0, rankedLocalProjects.length - MAX_UNRESOLVED_PROJECTS);
  const candidateSummary =
    candidateList.length === 0
      ? "No local projects are registered on this machine."
      : `Local projects: ${candidateList
          .map((candidate) => `${candidate.name} (${candidate.path})`)
          .join(", ")}${omittedCount > 0 ? `, plus ${omittedCount} more` : ""}.`;
  const unresolved = (reason: ProjectUnresolvedReason, detail: string): ResolveProjectResult => ({
    kind: "unresolved",
    reason,
    message: `${detail} ${candidateSummary}`,
    projects: candidateList,
    omittedCount,
  });

  switch (target.kind) {
    case "id": {
      const project = all.find((candidate) => candidate.id === target.projectId);
      if (project === undefined || !isLocalProject(project)) {
        return unresolved(
          "not-found",
          `Project "${target.projectId}" was not found on this machine.`,
        );
      }
      return resolved("id", project, cloudProjectIdOf(project));
    }
    case "cwd": {
      const expanded = expandHome(target.cwd);
      if (!NodePath.isAbsolute(expanded)) {
        return unresolved(
          "invalid-cwd",
          `Enter an absolute folder path, such as /home/you/repo or ~/repo: ${target.cwd}.`,
        );
      }
      const cwd = NodePath.resolve(expanded);
      const matches = all
        .filter(
          (project) =>
            isLocalProject(project) &&
            !project.isScratch &&
            project.folderMissing === undefined &&
            isWithin(NodePath.resolve(project.path), cwd),
        )
        .toSorted((a, b) => b.path.length - a.path.length);
      const match = matches[0];
      if (match !== undefined) return resolved("cwd", match, cloudProjectIdOf(match));

      const state = yield* directoryState(cwd);
      if (state === "missing")
        return unresolved("invalid-cwd", `Directory does not exist: ${cwd}.`);
      if (state === "file") return unresolved("invalid-cwd", `Path is not a directory: ${cwd}.`);
      if (!target.create) {
        return unresolved(
          "not-found",
          `No project is registered for ${cwd}. Pass create: true to add it, or choose a local project.`,
        );
      }
      const created = yield* service.create({ path: cwd }).pipe(Effect.result);
      if (created._tag === "Failure") {
        return unresolved(
          "invalid-cwd",
          `Could not create a project at ${cwd}: ${created.failure.message}`,
        );
      }
      const createdGit = yield* scanLocalGitProjects([created.success]);
      const createdCloudProjectId = createdGit[0]?.remote.projectId ?? null;
      return resolved("cwd-created", created.success, createdCloudProjectId);
    }
    case "scratch": {
      const ensured = yield* service.ensureScratch({}).pipe(Effect.result);
      if (ensured._tag === "Failure") {
        return unresolved(
          "not-found",
          `Could not open the No project folder: ${ensured.failure.message}`,
        );
      }
      return resolved("scratch", ensured.success, null);
    }
    case "git-remote": {
      if (target.cloudProjectId === null) {
        return unresolved(
          "no-git-remote",
          "The repository has no Git origin remote Scuttle can match to a project.",
        );
      }
      const wanted = normalizeCloudProjectId(target.cloudProjectId);
      const matches = localGit
        .filter((entry) => normalizeCloudProjectId(entry.remote.projectId) === wanted)
        .toSorted((a, b) => byRecentActivity(a.project, b.project));
      const first = matches[0];
      if (first === undefined) {
        return unresolved(
          "not-found",
          `No local project matches cloud project "${target.cloudProjectId}".`,
        );
      }
      const alternatives = matches
        .slice(1)
        .map((entry: LocalGitProject) => toCandidate(entry.project, entry.remote.projectId));
      return resolved("git-remote", first.project, first.remote.projectId, alternatives);
    }
  }
});
