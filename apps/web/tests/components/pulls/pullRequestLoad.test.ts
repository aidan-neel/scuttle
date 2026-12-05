import { describe, expect, test } from "bun:test";
import type { GitStatus, Project, PullRequest } from "@scuttle/contracts";
import {
  allProjectsFailed,
  loadPullRequests,
  PULL_REQUEST_PAGE_SIZE,
  type PullRequestGitApi,
} from "../../../src/components/pulls/pullRequestLoad.ts";
import { makePull, makeProject, repoStatus } from "../../support/pullRequestFixtures.ts";

type Outcome<T> = { readonly ok: T } | { readonly error: string };

const fakeApi = (
  lists: Record<string, Outcome<ReadonlyArray<PullRequest>>>,
  statuses: Record<string, Outcome<GitStatus>> = {},
): PullRequestGitApi => {
  const settle = <T>(outcome: Outcome<T> | undefined, id: string): Promise<T> => {
    if (outcome === undefined) return Promise.reject(new Error(`no fake for ${id}`));
    return "ok" in outcome ? Promise.resolve(outcome.ok) : Promise.reject(new Error(outcome.error));
  };

  return {
    listPullRequests: async (target) => ({
      forge: "github",
      authSource: "gh-cli",
      repo: `acme/${target.projectId}`,
      items: await settle(lists[target.projectId], target.projectId),
    }),
    getGitStatus: (target) => settle(statuses[target.projectId], target.projectId),
  };
};

const NO_REMOTE = "This repository has no remote. Add one with `git remote add origin <url>`.";
const sivir = makeProject("sivir", "sivir-ui");
const local = makeProject("local", "scuttle-l22-proj");
const bogus = makeProject("bogus", "bogus-remote");

const load = (api: PullRequestGitApi, projects: ReadonlyArray<Project>) =>
  loadPullRequests(api, projects);

describe("loadPullRequests", () => {
  test("skips a local repository with no remote instead of failing the page", async () => {
    const api = fakeApi(
      { sivir: { ok: [] }, local: { error: NO_REMOTE } },
      { local: { ok: repoStatus("none") } },
    );
    const state = await load(api, [sivir, local]);

    expect(state).toMatchObject({ kind: "ready", entries: [], failures: [], loaded: 1 });
    expect(allProjectsFailed(state)).toBe(false);
  });

  test("skips a repository whose remote is not on GitHub or GitLab", async () => {
    const api = fakeApi(
      { sivir: { ok: [] }, local: { error: "not a forge" } },
      { local: { ok: repoStatus("other") } },
    );

    expect(await load(api, [sivir, local])).toMatchObject({ failures: [], loaded: 1 });
  });

  test("keeps a real failure beside a project that loaded, so the page is not replaced", async () => {
    const api = fakeApi(
      { sivir: { ok: [makePull()] }, bogus: { error: "acme/bogus was not found." } },
      { bogus: { ok: repoStatus("github") } },
    );
    const state = await load(api, [sivir, bogus]);

    expect(state).toMatchObject({
      loaded: 1,
      failures: [{ projectName: "bogus-remote", message: "acme/bogus was not found." }],
    });
    expect(allProjectsFailed(state)).toBe(false);
  });

  test("keeps the original failure when the git status read also fails", async () => {
    const api = fakeApi({ bogus: { error: "network down" } }, { bogus: { error: "status down" } });
    const state = await load(api, [bogus]);

    expect(state).toMatchObject({
      loaded: 0,
      failures: [{ projectName: "bogus-remote", message: "network down" }],
    });
    expect(allProjectsFailed(state)).toBe(true);
  });

  test("names each repository that returned a full page of pull requests", async () => {
    const full = Array.from({ length: PULL_REQUEST_PAGE_SIZE }, (_, index) =>
      makePull({ number: index + 1 }),
    );
    const state = await load(fakeApi({ sivir: { ok: full }, bogus: { ok: [makePull()] } }), [
      sivir,
      bogus,
    ]);

    expect(state).toMatchObject({ capped: ["sivir"] });
  });
});
