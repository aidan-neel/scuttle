import { describeApiError, type ScuttleGitApi } from "@scuttle/client-runtime";
import type { ForgeKind, GitStatus, Project } from "@scuttle/contracts";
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

export type PullRequestGitApi = Pick<
  ScuttleGitApi,
  "listPullRequests" | "getGitStatus" | "listForges"
>;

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
  /** Reads only signed-in checkouts, so a page that merely glances never sends a doomed request. */
  readonly signedInOnly?: boolean;
}

const signedInForges = async (api: PullRequestGitApi): Promise<ReadonlySet<ForgeKind>> => {
  const statuses = await api.listForges(false).catch(() => []);
  return new Set(statuses.flatMap(({ forge, connected }) => (connected ? [forge] : [])));
};

const isSignedInCheckout = async (
  api: PullRequestGitApi,
  project: Project,
  forges: ReadonlySet<ForgeKind>,
): Promise<boolean> => {
  const status = await api.getGitStatus({ projectId: project.id }).catch(() => null);
  const forge = status?.kind === "repo" ? status.remote?.forge : undefined;
  return (forge === "github" || forge === "gitlab") && forges.has(forge);
};

const signedInProjects = async (api: PullRequestGitApi, projects: ReadonlyArray<Project>) => {
  if (projects.length === 0) return projects;
  const forges = await signedInForges(api);
  if (forges.size === 0) return [];
  const readable = await Promise.all(
    projects.map((project) => isSignedInCheckout(api, project, forges)),
  );
  return projects.filter((_, index) => readable[index]);
};

const loadProject = async (api: PullRequestGitApi, project: Project): Promise<ProjectResult> => {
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
  { signedInOnly = false }: PullRequestLoadOptions = {},
): Promise<PullRequestListState> => {
  const wanted = signedInOnly ? await signedInProjects(api, projects) : projects;
  const results = await Promise.all(wanted.map((project) => loadProject(api, project)));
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
