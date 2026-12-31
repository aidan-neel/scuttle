import { describeApiError, type ScuttleGitApi } from "@scuttle/client-runtime";
import type { GitStatus, Project } from "@scuttle/contracts";
import { type PullRequestEntry, pullRequestKey } from "./pullRequestGroups.ts";
import { repoName } from "./pullRequestSearch.ts";

export const PULL_REQUEST_PAGE_SIZE = 30;

export interface ProjectFailure {
  readonly projectName: string;
  readonly message: string;
}

export type PullRequestListState =
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly entries: ReadonlyArray<PullRequestEntry>;
      readonly failures: ReadonlyArray<ProjectFailure>;
      readonly loaded: number;
      readonly capped: ReadonlyArray<string>;
    };

export type PullRequestGitApi = Pick<ScuttleGitApi, "listPullRequests" | "getGitStatus">;

type ProjectResult =
  | { readonly kind: "ok"; readonly entries: ReadonlyArray<PullRequestEntry> }
  | { readonly kind: "skipped" }
  | { readonly kind: "failed"; readonly failure: ProjectFailure };

const hasForgeRemote = (status: GitStatus): boolean =>
  status.kind === "repo" &&
  (status.remote?.forge === "github" || status.remote?.forge === "gitlab");

const classifyFailure = async (
  api: PullRequestGitApi,
  project: Project,
  error: unknown,
): Promise<ProjectResult> => {
  const status = await api.getGitStatus({ projectId: project.id }).catch(() => null);
  if (status !== null && !hasForgeRemote(status)) return { kind: "skipped" };

  const message = describeApiError(error, "Could not load pull requests.");
  return { kind: "failed", failure: { projectName: project.name, message } };
};

interface PullRequestLoadOptions {
  /** Asks the checkout for a forge remote first, so a page that only glances never sends a doomed request. */
  readonly remoteFirst?: boolean;
}

const loadProject = async (
  api: PullRequestGitApi,
  project: Project,
  { remoteFirst = false }: PullRequestLoadOptions,
): Promise<ProjectResult> => {
  if (remoteFirst) {
    const status = await api.getGitStatus({ projectId: project.id }).catch(() => null);
    if (status === null || !hasForgeRemote(status)) return { kind: "skipped" };
  }
  try {
    const list = await api.listPullRequests({ projectId: project.id });
    const entries = list.items.map((pull) => ({
      key: pullRequestKey(project.id, pull.number),
      projectId: project.id,
      projectName: project.name,
      forge: list.forge,
      repo: list.repo,
      pull,
    }));
    return { kind: "ok", entries };
  } catch (error) {
    return classifyFailure(api, project, error);
  }
};

export const loadPullRequests = async (
  api: PullRequestGitApi,
  projects: ReadonlyArray<Project>,
  options: PullRequestLoadOptions = {},
): Promise<PullRequestListState> => {
  const results = await Promise.all(projects.map((project) => loadProject(api, project, options)));
  const loaded = results.flatMap((result) => (result.kind === "ok" ? [result.entries] : []));
  const failures = results.flatMap((result) => (result.kind === "failed" ? [result.failure] : []));
  const capped = loaded.flatMap((entries) =>
    entries.length >= PULL_REQUEST_PAGE_SIZE && entries[0] !== undefined
      ? [repoName(entries[0])]
      : [],
  );

  return { kind: "ready", entries: loaded.flat(), failures, loaded: loaded.length, capped };
};

export const allProjectsFailed = (state: PullRequestListState): boolean =>
  state.kind === "ready" && state.loaded === 0 && state.failures.length > 0;
