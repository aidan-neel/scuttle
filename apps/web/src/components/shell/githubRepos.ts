import { ServerFetchError } from "@scuttle/client-runtime";
import type { GithubRepo } from "@scuttle/contracts";

const pushedMs = (repo: GithubRepo): number => {
  const parsed = Date.parse(repo.pushedAt ?? repo.updatedAt ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
};

export const sortByRecentlyPushed = (repos: ReadonlyArray<GithubRepo>): ReadonlyArray<GithubRepo> =>
  repos.toSorted((a, b) => pushedMs(b) - pushedMs(a));

export const cloneDestination = (
  previous: string,
  name: string,
  fallbackParent: string,
): string => {
  const trimmed = previous.trim().replace(/\/+$/, "");
  const slash = trimmed.lastIndexOf("/");
  const parent = slash > 0 ? trimmed.slice(0, slash) : fallbackParent;
  return `${parent}/${name}`;
};

export const needsGithubSignIn = (error: unknown): boolean =>
  error instanceof ServerFetchError && error.status === 401;
