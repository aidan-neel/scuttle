import type { GitStatus, Project, PullRequest } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import type { PullRequestEntry } from "../../src/components/pulls/pullRequestGroups.ts";

export const makePull = (overrides: Partial<PullRequest> = {}): PullRequest => ({
  number: 640,
  title: "Cache node modules between runs",
  url: "https://github.com/acme/electrobun/pull/640",
  state: "open",
  isDraft: false,
  author: "YoavCodes",
  headBranch: "cache-node",
  baseBranch: "main",
  updatedAt: "2026-12-04T10:00:00.000Z",
  status: { kind: "unknown" },
  ...overrides,
});

export const makeEntry = (
  number: number,
  overrides: Partial<PullRequest> = {},
  repo = "acme/electrobun",
): PullRequestEntry => ({
  key: `p1:${number}`,
  projectId: ProjectId.make("p1"),
  projectName: "electrobun-app",
  forge: "github",
  repo,
  pull: makePull({ number, ...overrides }),
});

export const makeProject = (id: string, name: string): Project => ({
  id: ProjectId.make(id),
  name,
  path: `/work/${name}`,
  isGitRepo: true,
  isScratch: false,
  defaultBranch: "main",
  createdAt: "2026-12-04T10:00:00.000Z",
  updatedAt: "2026-12-04T10:00:00.000Z",
});

export const repoStatus = (forge: "github" | "none" | "other"): GitStatus => ({
  kind: "repo",
  branch: "main",
  upstream: null,
  ahead: 0,
  behind: 0,
  hasCommits: true,
  remote:
    forge === "none"
      ? null
      : {
          name: "origin",
          url: "git@example.com:acme/repo.git",
          forge,
          host: "example.com",
          owner: "acme",
          repo: "repo",
          webUrl: null,
        },
  forge,
  files: [],
  summary: { changed: 0, staged: 0, untracked: 0, conflicted: 0, additions: 0, deletions: 0 },
});
