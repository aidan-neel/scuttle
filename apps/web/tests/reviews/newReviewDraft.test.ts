import { describe, expect, test } from "bun:test";
import type { PrReadInput, PrSnapshot } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import type { PullRequestEntry } from "@/components/pulls/pullRequestGroups.ts";
import {
  branchDefaults,
  buildCreateInput,
  type DraftSources,
  matchPullRequests,
  type NewReviewDraft,
  resolvePullRequest,
  splitRepo,
} from "@/components/reviews/newReviewDraft.ts";
import { branchNamed, FAST_MODEL } from "./reviewFixtures.ts";

const projectId = ProjectId.make("p1");

const entry = (number: number, title: string): PullRequestEntry => ({
  key: `p1:${number}`,
  projectId,
  projectName: "atlas-checkout",
  forge: "github",
  repo: "northwind/atlas",
  pull: {
    number,
    title,
    url: `https://github.com/northwind/atlas/pull/${number}`,
    state: "open",
    isDraft: false,
    author: "mira-okafor",
    headBranch: `feat/${number}`,
    baseBranch: "main",
    updatedAt: "2026-12-20T10:00:00.000Z",
    status: { kind: "unknown" },
  },
});

const pulls = [
  entry(48, "Retry failed uploads"),
  entry(482, "Retry the token refresh"),
  entry(471, "Show stock levels"),
];

const numbers = (entries: ReadonlyArray<PullRequestEntry>) =>
  entries.map((item) => item.pull.number);

const draft = (overrides: Partial<NewReviewDraft> = {}): NewReviewDraft => ({
  projectId,
  kind: "uncommitted",
  pullQuery: "",
  baseRef: null,
  headRef: null,
  stagedOnly: false,
  mode: "flash",
  modelSelection: null,
  instructions: "",
  ...overrides,
});

const snapshot: PrSnapshot = {
  forge: "github",
  repo: "northwind/atlas",
  number: 12,
  title: "An older change",
  url: "https://github.com/northwind/atlas/pull/12",
  state: "closed",
  isDraft: false,
  headSha: "abc123",
  headBranch: "fix/older",
  baseBranch: "main",
  mergeable: "unknown",
  passedChecks: 0,
  failedChecks: 0,
  pendingChecks: 0,
  checks: [],
  comments: [],
  updatedAt: "2026-12-01T10:00:00.000Z",
};

const sources = (overrides: Partial<DraftSources> = {}): DraftSources => ({
  pulls,
  branches: [
    branchNamed("main", { isDefault: true }),
    branchNamed("feat/stock", { isCurrent: true }),
  ],
  readPull: () => Promise.reject(new Error("unexpected lookup")),
  ...overrides,
});

describe("pull request search", () => {
  test("matches titles, number prefixes and links", () => {
    expect(numbers(matchPullRequests(pulls, "retry"))).toEqual([48, 482]);
    expect(numbers(matchPullRequests(pulls, "#48"))).toEqual([48, 482]);
    expect(
      numbers(matchPullRequests(pulls, "https://github.com/Northwind/Atlas/pull/471")),
    ).toEqual([471]);
    expect(matchPullRequests(pulls, "https://github.com/other/repo/pull/471")).toEqual([]);
  });

  test("resolves an exact number even when it prefixes another", () => {
    expect(resolvePullRequest(pulls, "48")?.pull.number).toBe(48);
    expect(resolvePullRequest(pulls, "4")).toBeNull();
  });

  test("resolves a title only when one pull request matches", () => {
    expect(resolvePullRequest(pulls, "stock")?.pull.number).toBe(471);
    expect(resolvePullRequest(pulls, "retry")).toBeNull();
    expect(resolvePullRequest(pulls, " ")).toBeNull();
  });
});

test("splitRepo keeps nested groups in the owner", () => {
  expect(splitRepo("northwind/web/atlas")).toEqual({ owner: "northwind/web", repo: "atlas" });
  expect(splitRepo("atlas")).toEqual({ owner: "", repo: "atlas" });
});

describe("branchDefaults", () => {
  test("reviews the current branch against the default one", () => {
    expect(branchDefaults(sources().branches)).toEqual({ baseRef: "main", headRef: "feat/stock" });
  });

  test("leaves the reviewed branch open when the default branch is checked out", () => {
    const branches = [branchNamed("main", { isDefault: true, isCurrent: true })];
    expect(branchDefaults(branches)).toEqual({ baseRef: "main", headRef: "" });
  });
});

describe("buildCreateInput", () => {
  test("sends only what was chosen", async () => {
    expect(await buildCreateInput(draft({ stagedOnly: true }), sources())).toEqual({
      ok: true,
      input: {
        projectId,
        target: { kind: "uncommitted", stagedOnly: true },
        mode: "flash",
        trigger: "manual",
      },
    });
  });

  test("adds a chosen model and trimmed instructions", async () => {
    const result = await buildCreateInput(
      draft({ mode: "deep", modelSelection: FAST_MODEL, instructions: "  Check retries \n" }),
      sources(),
    );
    expect(result).toMatchObject({
      ok: true,
      input: { mode: "deep", modelSelection: FAST_MODEL, instructions: "Check retries" },
    });
  });

  test("fills in the branches that were not edited", async () => {
    const result = await buildCreateInput(draft({ kind: "branch" }), sources());
    expect(result).toMatchObject({
      input: { target: { kind: "branch", baseRef: "main", headRef: "feat/stock" } },
    });
  });

  test("refuses a missing project, a missing branch and a branch against itself", async () => {
    expect(await buildCreateInput(draft({ projectId: null }), sources())).toEqual({
      ok: false,
      message: "Choose a project.",
    });
    expect(await buildCreateInput(draft({ kind: "branch", headRef: " " }), sources())).toEqual({
      ok: false,
      message: "Choose both branches.",
    });
    expect(await buildCreateInput(draft({ kind: "branch", headRef: "main" }), sources())).toEqual({
      ok: false,
      message: "Choose two different branches.",
    });
  });

  test("uses a listed pull request without asking the server", async () => {
    const result = await buildCreateInput(
      draft({ kind: "pull_request", pullQuery: "#471" }),
      sources(),
    );
    expect(result).toMatchObject({
      input: {
        target: { prNumber: 471, owner: "northwind", repo: "atlas", headBranch: "feat/471" },
      },
    });
  });

  test("looks up a pull request that is not in the open list", async () => {
    const asked: PrReadInput[] = [];
    const readPull = (input: PrReadInput) => {
      asked.push(input);
      return Promise.resolve(snapshot);
    };
    const build = (pullQuery: string) =>
      buildCreateInput(draft({ kind: "pull_request", pullQuery }), sources({ readPull }));

    expect(await build("12")).toMatchObject({
      input: { target: { kind: "pull_request", prNumber: 12, headBranch: "fix/older" } },
    });
    await build(snapshot.url);
    expect(asked).toEqual([
      { projectId, number: 12 },
      { projectId, url: snapshot.url },
    ]);
  });

  test("asks for one pull request when the words match none or several", async () => {
    const build = (pullQuery: string) =>
      buildCreateInput(draft({ kind: "pull_request", pullQuery }), sources());
    expect(await build("")).toEqual({ ok: false, message: "Choose a pull request." });
    expect(await build("retry")).toEqual({
      ok: false,
      message: "Choose one pull request from the list.",
    });
  });
});
