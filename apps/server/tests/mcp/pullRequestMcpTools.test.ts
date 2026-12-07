import { describe, expect, it } from "bun:test";
import { PrLink, PrWatch, type PullRequest, type PrSectionsInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { dispatchPrWatchMcpTool } from "../../src/mcp/prWatchMcpTools.ts";
import {
  dispatchPullRequestMcpTool,
  type PullRequestMcpDeps,
} from "../../src/mcp/pullRequestMcpTools.ts";
import { GitForgeError } from "../../src/services/gitForge/errors.ts";
import type { PrWatchServiceShape } from "../../src/services/PrWatchService.ts";

const SESSION = { threadId: "thread-1", projectId: "proj-1", createdAt: 0, lastSeenAt: 0 };
const URL_42 = "https://github.com/acme/widgets/pull/42";

const link = (number: number) =>
  Schema.decodeUnknownSync(PrLink)({
    threadId: "thread-1",
    projectId: "proj-1",
    forge: "github",
    repo: "acme/widgets",
    number,
    url: `https://github.com/acme/widgets/pull/${number}`,
    title: `PR ${number}`,
    createdAt: "2026-12-01T00:00:00.000Z",
  });

const watch42 = Schema.decodeUnknownSync(PrWatch)({
  id: "watch-1",
  threadId: "thread-1",
  projectId: "proj-1",
  forge: "github",
  repo: "acme/widgets",
  number: 42,
  url: URL_42,
  title: "PR 42",
  until: "checks",
  status: "watching",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

const pull = (number: number, headBranch: string): PullRequest => ({
  number,
  title: `PR ${number}`,
  url: `https://github.com/acme/widgets/pull/${number}`,
  state: "open",
  isDraft: false,
  author: "me",
  headBranch,
  baseBranch: "main",
  updatedAt: "2026-12-01T00:00:00.000Z",
  status: { kind: "unknown" },
});

const setup = (branch: string) => {
  const linked: Array<string> = [];
  const created: Array<string> = [];
  const unused = () => Effect.die("unused");
  const deps: PullRequestMcpDeps = {
    prs: {
      listLinks: () => Effect.succeed([link(42), link(43)]),
      listWatches: () => Effect.succeed([watch42]),
      linkPr: (input) =>
        Effect.sync(() => {
          linked.push(input.url ?? "");
          return link(42);
        }),
      unlinkPr: () => Effect.succeed(1),
      mergePr: unused,
      updatePr: unused,
      respondPr: unused,
      reviewPr: unused,
    },
    forge: {
      status: () =>
        Effect.succeed({
          kind: "repo",
          branch,
          upstream: null,
          ahead: 0,
          behind: 0,
          hasCommits: true,
          remote: null,
          forge: "github",
          files: [],
          summary: {
            changed: 0,
            staged: 0,
            untracked: 0,
            conflicted: 0,
            additions: 0,
            deletions: 0,
          },
        }),
      listPullRequests: () =>
        Effect.succeed({
          forge: "github",
          authSource: "gh-cli",
          repo: "acme/widgets",
          items: [pull(42, "feat/existing")],
        }),
      createPullRequest: (_target, input) =>
        input.title === "fail"
          ? Effect.fail(new GitForgeError({ reason: "rejected", detail: "no" }))
          : Effect.sync(() => {
              created.push(input.title);
              return pull(50, branch);
            }),
    },
  };
  const call = (name: string, args: Record<string, unknown> = {}) =>
    dispatchPullRequestMcpTool(name, args, SESSION, deps);
  return { call, linked, created };
};

describe("pull request MCP tools", () => {
  it("lists thread PRs with a watched flag, without watching linked ones", async () => {
    const { call } = setup("feat/x");
    const result = await call("scuttle_pr_list_thread");
    expect(result).toMatchObject({
      pullRequests: [
        { number: 42, watched: true },
        { number: 43, watched: false },
      ],
    });
  });

  it("returns the branch's open PR instead of opening a second one", async () => {
    const { call, created, linked } = setup("feat/existing");
    const result = await call("scuttle_pr_create", { title: "Add widgets" });
    expect(result).toMatchObject({ number: 42, created: false });
    expect(created).toEqual([]);
    expect(linked).toEqual([URL_42]);
  });

  it("opens a PR for a new branch and links it to the thread", async () => {
    const { call, created, linked } = setup("feat/new");
    const result = await call("scuttle_pr_create", { title: "Add widgets", body: "Why." });
    expect(result).toMatchObject({ number: 50, created: true });
    expect(created).toEqual(["Add widgets"]);
    expect(linked).toEqual(["https://github.com/acme/widgets/pull/50"]);
  });

  it("rejects a merge call without expectedHeadSha before reaching the service", async () => {
    const { call } = setup("feat/x");
    await expect(call("scuttle_pr_merge", { number: 42 })).rejects.toThrow(/expectedHeadSha/);
  });
});

describe("scuttle_pr_read", () => {
  it("reads checks and comments by default and passes requested sections through", async () => {
    const seen: Array<PrSectionsInput> = [];
    const unused = () => Effect.die("unused");
    const service: PrWatchServiceShape = {
      listWatches: unused,
      watch: unused,
      unwatch: unused,
      unwatchByTarget: unused,
      pollOne: unused,
      pollAll: unused,
      readPr: unused,
      getCiLogs: unused,
      rerunCi: unused,
      listLinks: unused,
      linkPr: unused,
      unlinkPr: unused,
      readPrSections: (input) =>
        Effect.sync(() => {
          seen.push(input);
          return {
            forge: "github",
            repo: "acme/widgets",
            number: 42,
            url: URL_42,
            title: "PR 42",
            state: "open",
            isDraft: false,
            headSha: "abc1234",
            headBranch: "feat",
            baseBranch: "main",
            mergeability: "mergeable",
            checks: { passed: 1, pending: 0, failed: [] },
            unresolvedThreads: 0,
          };
        }),
      mergePr: unused,
      updatePr: unused,
      respondPr: unused,
      reviewPr: unused,
    };
    const guard = { assertThread: () => undefined };
    await dispatchPrWatchMcpTool("scuttle_pr_read", { number: 42 }, SESSION, service, guard);
    await dispatchPrWatchMcpTool(
      "scuttle_pr_read",
      { number: 42, include: ["threads", "diff"] },
      SESSION,
      service,
      guard,
    );
    expect(seen.map((input) => input.include)).toEqual([
      ["checks", "comments"],
      ["threads", "diff"],
    ]);
    expect(seen[0]).toMatchObject({ threadId: "thread-1", projectId: "proj-1", number: 42 });
  });
});
