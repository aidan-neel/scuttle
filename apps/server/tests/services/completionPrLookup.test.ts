import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import {
  type CompletionProbeInput,
  judgeCompletion,
  makeCompletionProbe,
} from "../../src/services/agent/completionCheck.ts";
import type { CommandRunner } from "../../src/services/gitForge/processRunner.ts";
import { makeGithubAccess } from "../../src/services/prWatch/githubAccount.ts";
import {
  githubAccount,
  json,
  PR_URL,
  type Route,
  snapshotRoutes,
} from "../support/githubPrHttpHarness.ts";
import { makeGhPr } from "../support/prWatchHarness.ts";

const HEAD = "abc1234567890";
const INPUT: CompletionProbeInput = {
  cwd: ".",
  branch: "feat/pr",
  baseBranch: "main",
  claimedPrUrl: undefined,
  knownPrUrl: undefined,
};

interface Reply {
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
}

const GIT: Readonly<Record<string, Reply>> = {
  "git status": { stdout: "" },
  "git rev-list": { stdout: "2\n" },
  "git branch": { stdout: "feat/pr\n" },
  "git rev-parse": { stdout: `${HEAD}\n` },
  "git remote": { stdout: "git@github.com:acme/widgets.git\n" },
  "gh api": { stdout: '{"behind_by":0}' },
};

const scriptedRunner = (replies: Readonly<Record<string, Reply>>) => {
  const calls: string[] = [];
  const runner: CommandRunner = (argv) =>
    Effect.sync(() => {
      calls.push(argv.join(" "));
      const all: Readonly<Record<string, Reply>> = { ...GIT, ...replies };
      const reply = all[argv.slice(0, 3).join(" ")] ?? all[argv.slice(0, 2).join(" ")];
      return {
        exitCode: reply?.exitCode ?? (reply ? 0 : 1),
        stdout: reply?.stdout ?? "",
        stderr: reply?.stderr ?? (reply ? "" : `unexpected: ${argv.join(" ")}`),
        timedOut: false,
      };
    });
  return { runner, calls };
};

const noAccounts = makeGithubAccess({ get: () => null }, () =>
  Promise.reject(new Error("no network")),
);

const listed = (state: string, headRefOid = HEAD) => ({
  stdout: JSON.stringify([{ url: PR_URL, state, headRefOid }]),
});

const verdictWith = async (
  replies: Readonly<Record<string, Reply>>,
  input: Partial<CompletionProbeInput> = {},
) => {
  const { runner, calls } = scriptedRunner(replies);
  const probe = makeCompletionProbe(runner, noAccounts);
  const evidence = await Effect.runPromise(probe({ ...INPUT, ...input }));
  return { verdict: judgeCompletion({ kind: "pr" }, evidence), evidence, calls };
};

describe("looking up a worker's PR when its report links none", () => {
  it("judges the open PR of the branch checked out in its workspace", async () => {
    const { verdict, evidence, calls } = await verdictWith(
      { "gh pr list": listed("OPEN", "other"), "gh pr view": { stdout: makeGhPr() } },
      { branch: "stale/thread-branch" },
    );

    expect(verdict).toEqual({ kind: "verified", notes: [] });
    expect(evidence.pr).toMatchObject({ kind: "found", snapshot: { url: PR_URL } });
    expect(calls.some((call) => call.startsWith("gh pr list --head feat/pr "))).toBe(true);
  });

  it("reports a missing PR only when the forge has none for the branch", async () => {
    const { verdict } = await verdictWith({ "gh pr list": { stdout: "[]" } });

    expect(verdict).toEqual({
      kind: "needs_review",
      reasons: ["No open pull request exists for its branch `feat/pr`."],
    });
  });

  it("ignores a merged PR left over from earlier work on the branch", async () => {
    const reused = await verdictWith({ "gh pr list": listed("MERGED", "older-commit") });
    expect(reused.evidence.pr.kind).toBe("none");

    const shipped = await verdictWith({
      "gh pr list": listed("MERGED"),
      "gh pr view": { stdout: makeGhPr({ state: "MERGED" }) },
    });
    expect(shipped.verdict).toEqual({ kind: "verified", notes: [] });
  });

  it("says the lookup failed instead of claiming there is no PR", async () => {
    for (const stderr of ['Executable not found in $PATH: "gh"', "API rate limit exceeded"]) {
      const { verdict } = await verdictWith({ "gh pr list": { exitCode: 1, stderr } });

      expect(verdict).toEqual({
        kind: "needs_review",
        reasons: [
          `Scuttle could not look up the pull request for its branch \`feat/pr\`, so there may be one: ${stderr}`,
        ],
      });
    }
  });

  it("falls back to the PR an earlier report from the worker linked", async () => {
    const { verdict } = await verdictWith(
      { "gh pr list": { stdout: "[]" }, "gh pr view": { stdout: makeGhPr() } },
      { knownPrUrl: PR_URL },
    );

    expect(verdict).toEqual({ kind: "verified", notes: [] });
  });

  it("finds a GitLab merge request by its source branch", async () => {
    const url = "https://gitlab.com/acme/widgets/-/merge_requests/12";
    const { evidence } = await verdictWith({
      "git remote": { stdout: "https://gitlab.com/acme/widgets.git\n" },
      "glab mr list": { stdout: JSON.stringify([{ web_url: url, state: "opened", sha: HEAD }]) },
      "glab mr view": {
        stdout: JSON.stringify({
          iid: 12,
          title: "MR",
          web_url: url,
          state: "opened",
          source_branch: "feat/pr",
          target_branch: "main",
        }),
      },
    });

    expect(evidence.pr).toMatchObject({ kind: "found", snapshot: { url } });
  });

  it("uses the connected GitHub account, so it works without gh", async () => {
    const routes: ReadonlyArray<Route> = [
      ...snapshotRoutes(),
      {
        method: "GET",
        match: /\/pulls\?head=acme%3Afeat%2Fpr&state=all/,
        reply: () => json([{ html_url: PR_URL, state: "open", head: { sha: HEAD } }]),
      },
    ];
    const access = makeGithubAccess({ get: () => githubAccount() }, async (url, init) => {
      const method = init?.method ?? "GET";
      const route = routes.find((r) => r.method === method && r.match.test(url));
      if (!route) throw new Error(`no route for ${url}`);
      return route.reply({ method, url, headers: {}, body: null });
    });
    const { runner, calls } = scriptedRunner({});
    const evidence = await Effect.runPromise(makeCompletionProbe(runner, access)(INPUT));

    expect(evidence.pr).toMatchObject({ kind: "found", snapshot: { url: PR_URL } });
    expect(calls.some((call) => call.startsWith("gh "))).toBe(false);
  });
});
