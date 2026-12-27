import type {
  CreateReviewInput,
  GitBranchInfo,
  ModelSelection,
  PrReadInput,
  PrSnapshot,
  ReviewMode,
  ReviewTarget,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import type { PullRequestEntry } from "@/components/pulls/pullRequestGroups.ts";
import { parsePrUrl } from "@/components/thread/entityLinks.ts";

export type TargetKind = ReviewTarget["kind"];

export interface NewReviewDraft {
  readonly projectId: ProjectId | null;
  readonly kind: TargetKind;
  /** What was typed for a pull request: a number, a link, or words from its title. */
  readonly pullQuery: string;
  readonly baseRef: string | null;
  readonly headRef: string | null;
  readonly stagedOnly: boolean;
  readonly mode: ReviewMode;
  readonly modelSelection: ModelSelection | null;
  readonly instructions: string;
}

export type DraftResult =
  | { readonly ok: true; readonly input: CreateReviewInput }
  | { readonly ok: false; readonly message: string };

/** GitLab repositories can sit in nested groups, so only the last segment is the name. */
export const splitRepo = (slug: string): { readonly owner: string; readonly repo: string } => {
  const cut = slug.lastIndexOf("/");
  return { owner: slug.slice(0, Math.max(cut, 0)), repo: slug.slice(cut + 1) };
};

export const pullRequestTarget = (
  entry: Pick<PullRequestEntry, "repo" | "pull">,
): ReviewTarget => ({
  kind: "pull_request",
  prNumber: entry.pull.number,
  title: entry.pull.title,
  url: entry.pull.url,
  ...splitRepo(entry.repo),
  baseBranch: entry.pull.baseBranch,
  headBranch: entry.pull.headBranch,
});

const PULL_NUMBER = /^[#!]?(\d+)$/;

const typedPullNumber = (query: string): number | null => {
  const text = query.trim();
  const typed = PULL_NUMBER.exec(text)?.[1];
  return typed === undefined ? (parsePrUrl(text)?.number ?? null) : Number(typed);
};

export const matchPullRequests = (
  entries: ReadonlyArray<PullRequestEntry>,
  query: string,
): ReadonlyArray<PullRequestEntry> => {
  const text = query.trim().toLowerCase();
  if (text.length === 0) return entries;

  const link = parsePrUrl(query.trim());
  if (link !== null) {
    return entries.filter(
      (entry) =>
        entry.pull.number === link.number && entry.repo.toLowerCase() === link.repo.toLowerCase(),
    );
  }

  const number = typedPullNumber(text);
  return entries.filter((entry) =>
    number === null
      ? entry.pull.title.toLowerCase().includes(text)
      : String(entry.pull.number).startsWith(String(number)),
  );
};

/** The one open pull request the query names: by link, by exact number, or as the only match. */
export const resolvePullRequest = (
  entries: ReadonlyArray<PullRequestEntry>,
  query: string,
): PullRequestEntry | null => {
  if (query.trim().length === 0) return null;
  const matches = matchPullRequests(entries, query);
  const number = typedPullNumber(query);
  if (number !== null) return matches.find((entry) => entry.pull.number === number) ?? null;
  return matches.length === 1 ? (matches[0] ?? null) : null;
};

export const branchDefaults = (
  branches: ReadonlyArray<GitBranchInfo>,
): { readonly baseRef: string; readonly headRef: string } => {
  const baseRef = branches.find((branch) => branch.isDefault)?.name ?? "";
  const current = branches.find((branch) => branch.isCurrent)?.name ?? "";
  return { baseRef, headRef: current === baseRef ? "" : current };
};

/** How to ask the server for a typed pull request that is not in the open list. */
export const pullLookup = (query: string, projectId: ProjectId): PrReadInput | null => {
  const link = parsePrUrl(query.trim());
  if (link !== null) return { projectId, url: query.trim() };
  const number = typedPullNumber(query);
  return number === null ? null : { projectId, number };
};

export const snapshotTarget = (snapshot: PrSnapshot): ReviewTarget => ({
  kind: "pull_request",
  prNumber: snapshot.number,
  title: snapshot.title,
  url: snapshot.url,
  ...splitRepo(snapshot.repo),
  baseBranch: snapshot.baseBranch,
  headBranch: snapshot.headBranch,
});

type TargetResult =
  | { readonly ok: true; readonly target: ReviewTarget }
  | { readonly ok: false; readonly message: string };

const branchTarget = (
  draft: NewReviewDraft,
  branches: ReadonlyArray<GitBranchInfo>,
): TargetResult => {
  const defaults = branchDefaults(branches);
  const baseRef = (draft.baseRef ?? defaults.baseRef).trim();
  const headRef = (draft.headRef ?? defaults.headRef).trim();
  if (baseRef.length === 0 || headRef.length === 0) {
    return { ok: false, message: "Choose both branches." };
  }
  if (baseRef === headRef) return { ok: false, message: "Choose two different branches." };
  return { ok: true, target: { kind: "branch", baseRef, headRef } };
};

const pullTarget = async (
  draft: NewReviewDraft,
  projectId: ProjectId,
  sources: DraftSources,
): Promise<TargetResult> => {
  const listed = resolvePullRequest(sources.pulls, draft.pullQuery);
  if (listed !== null) return { ok: true, target: pullRequestTarget(listed) };
  if (draft.pullQuery.trim().length === 0) {
    return { ok: false, message: "Choose a pull request." };
  }
  const lookup = pullLookup(draft.pullQuery, projectId);
  if (lookup === null) return { ok: false, message: "Choose one pull request from the list." };
  return { ok: true, target: snapshotTarget(await sources.readPull(lookup)) };
};

export interface DraftSources {
  readonly pulls: ReadonlyArray<PullRequestEntry>;
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly readPull: (input: PrReadInput) => Promise<PrSnapshot>;
}

const resolveTarget = async (
  draft: NewReviewDraft,
  projectId: ProjectId,
  sources: DraftSources,
): Promise<TargetResult> => {
  switch (draft.kind) {
    case "uncommitted":
      return { ok: true, target: { kind: "uncommitted", stagedOnly: draft.stagedOnly } };
    case "branch":
      return branchTarget(draft, sources.branches);
    case "pull_request":
      return pullTarget(draft, projectId, sources);
  }
};

export const buildCreateInput = async (
  draft: NewReviewDraft,
  sources: DraftSources,
): Promise<DraftResult> => {
  if (draft.projectId === null) return { ok: false, message: "Choose a project." };
  const resolved = await resolveTarget(draft, draft.projectId, sources);
  if (!resolved.ok) return resolved;

  const instructions = draft.instructions.trim();
  return {
    ok: true,
    input: {
      projectId: draft.projectId,
      target: resolved.target,
      mode: draft.mode,
      trigger: "manual",
      ...(draft.modelSelection === null ? {} : { modelSelection: draft.modelSelection }),
      ...(instructions.length === 0 ? {} : { instructions }),
    },
  };
};
