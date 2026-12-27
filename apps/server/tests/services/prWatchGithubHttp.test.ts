import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { gitSync } from "../support/gitRepo.ts";
import {
  API,
  githubAccount,
  graphqlRoute,
  json,
  PR_URL,
  PROJECT_ID,
  type Route,
  snapshotRoutes,
  TOKEN,
  withGithubHttp,
} from "../support/githubPrHttpHarness.ts";
import { makeGhPr } from "../support/prWatchHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const ghCalls = (calls: ReadonlyArray<ReadonlyArray<string>>) =>
  calls.filter((argv) => argv[0] === "gh");

const THREADS = {
  data: {
    repository: {
      pullRequest: {
        reviewThreads: {
          nodes: [
            {
              id: "PRRT_open",
              isResolved: false,
              isOutdated: false,
              path: "src/a.ts",
              line: 3,
              comments: {
                nodes: [{ author: { login: "rev" }, body: "Rename.", createdAt: "2026-12-01" }],
              },
            },
            {
              id: "PRRT_done",
              isResolved: true,
              isOutdated: false,
              path: "src/b.ts",
              line: null,
              comments: { nodes: [] },
            },
          ],
        },
      },
    },
  },
};

describe("PR reads over GitHub HTTP without gh", () => {
  it("reads a PR snapshot with checks, comments, and inline review comments", async () => {
    await withGithubHttp({ routes: snapshotRoutes() }, async ({ svc, run, requests, cliCalls }) => {
      const pr = await run(svc.readPr({ url: PR_URL }));

      expect(pr).toMatchObject({
        forge: "github",
        repo: "acme/widgets",
        number: 42,
        author: "octo",
        state: "open",
        headSha: "abc1234567890",
        mergeable: "mergeable",
        reviewDecision: "CHANGES_REQUESTED",
        passedChecks: 1,
        failedChecks: 1,
        pendingChecks: 1,
      });
      expect(pr.checks.map((c) => [c.name, c.status, c.runId])).toEqual([
        ["typecheck", "passed", "9001"],
        ["test", "failed", "9002"],
        ["ci/legacy", "pending", undefined],
      ]);
      expect(pr.comments.map((c) => [c.id, c.author, c.body])).toEqual([
        ["comment:IC_1", "rev", "Looks close."],
        ["inline:501", "rev", "Rename this."],
        ["review:PRR_1", "lead", "[CHANGES_REQUESTED]"],
      ]);
      expect(ghCalls(cliCalls)).toEqual([]);
      expect(requests[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(requests[0]?.body).toMatchObject({
        variables: { owner: "acme", name: "widgets", number: 42 },
      });
    });
  });

  it("reads body, diff, and unresolved review threads", async () => {
    const routes: ReadonlyArray<Route> = [
      ...snapshotRoutes(),
      graphqlRoute("reviewThreads", () => json(THREADS)),
      {
        method: "GET",
        match: /\/repos\/acme\/widgets\/pulls\/42$/,
        reply: (request) =>
          request.headers.accept === "application/vnd.github.diff"
            ? new Response("diff --git a/x b/x\n+line\n")
            : json({ body: "PR body", node_id: "PR_node" }),
      },
    ];
    await withGithubHttp({ routes }, async ({ svc, run, cliCalls }) => {
      const sections = await run(
        svc.readPrSections({ url: PR_URL, include: ["body", "diff", "threads", "checks"] }),
      );

      expect(sections.body).toBe("PR body");
      expect(sections.diff).toEqual({ patch: "diff --git a/x b/x\n+line\n", truncated: false });
      expect(sections.unresolvedThreads).toBe(1);
      expect(sections.reviewThreads?.map((t) => t.id)).toEqual(["PRRT_open"]);
      expect(sections.checkRuns).toHaveLength(3);
      expect(ghCalls(cliCalls)).toEqual([]);
    });
  });

  it("fetches failed job logs and never sends the token to the redirected log host", async () => {
    const routes: ReadonlyArray<Route> = [
      ...snapshotRoutes(),
      {
        method: "GET",
        match: /\/actions\/jobs\/88\/logs$/,
        reply: () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://logs.blob.test/job-88?sig=abc" },
          }),
      },
      {
        method: "GET",
        match: /^https:\/\/logs\.blob\.test\/job-88/,
        reply: () => new Response("step 1\nstep 2\nError: test failed\n"),
      },
    ];
    await withGithubHttp({ routes }, async ({ svc, run, requests, cliCalls }) => {
      const logs = await run(svc.getCiLogs({ url: PR_URL, tailLines: 2 }));

      expect(logs.checks).toEqual([
        { name: "test", status: "failed", log: "step 2\nError: test failed" },
      ]);
      const blob = requests.find((r) => r.url.startsWith("https://logs.blob.test"));
      expect(blob?.headers.authorization).toBeUndefined();
      expect(ghCalls(cliCalls)).toEqual([]);
    });
  });

  it("falls back to a check summary when a job log is unavailable", async () => {
    await withGithubHttp({ routes: snapshotRoutes() }, async ({ svc, run }) => {
      const logs = await run(svc.getCiLogs({ url: PR_URL }));

      expect(logs.checks[0]?.log).toContain("test\tfailed\thttps://github.com/acme/widgets");
    });
  });

  it("reruns the failed jobs of each failed run", async () => {
    const routes: ReadonlyArray<Route> = [
      ...snapshotRoutes(),
      {
        method: "POST",
        match: /\/actions\/runs\/9002\/rerun-failed-jobs$/,
        reply: () => new Response(null, { status: 201 }),
      },
    ];
    await withGithubHttp({ routes }, async ({ svc, run, requests, cliCalls }) => {
      const result = await run(svc.rerunCi({ url: PR_URL }));

      expect(result.rerunRunIds).toEqual(["9002"]);
      expect(requests.some((r) => r.url === `${API}/actions/runs/9002/rerun-failed-jobs`)).toBe(
        true,
      );
      expect(ghCalls(cliCalls)).toEqual([]);
    });
  });

  it("finds the PR for the project's current branch through the pulls API", async () => {
    const { repo } = temp.gitRepo("gh-http-branch-");
    gitSync(repo, "remote", "add", "origin", "https://github.com/acme/widgets.git");
    gitSync(repo, "checkout", "-q", "-b", "feat/pr");
    const routes: ReadonlyArray<Route> = [
      ...snapshotRoutes(),
      {
        method: "GET",
        match: /\/pulls\?head=acme%3Afeat%2Fpr&state=all/,
        reply: () =>
          json([
            {
              html_url: "https://github.com/acme/widgets/pull/7",
              state: "closed",
              head: { sha: "old" },
            },
            { html_url: PR_URL, state: "open", head: { sha: "new" } },
          ]),
      },
    ];
    await withGithubHttp({ routes, projectPath: repo }, async ({ svc, run, cliCalls }) => {
      const pr = await run(svc.readPr({ projectId: PROJECT_ID }));

      expect(pr.number).toBe(42);
      expect(ghCalls(cliCalls)).toEqual([]);
    });
  });
});

describe("PR reads fall back to gh", () => {
  const ghRunner = (argv: ReadonlyArray<string>) =>
    Effect.succeed({
      exitCode: argv[1] === "pr" ? 0 : 1,
      stdout: argv[1] === "pr" ? makeGhPr() : "",
      stderr: "",
      timedOut: false,
    });

  it("uses gh when no GitHub credential is stored", async () => {
    await withGithubHttp(
      { routes: [], account: null, runner: ghRunner },
      async ({ svc, run, requests, cliCalls }) => {
        const pr = await run(svc.readPr({ url: PR_URL }));

        expect(pr.title).toBe("feat: add PR watch");
        expect(requests).toEqual([]);
        expect(cliCalls[0]?.slice(0, 3)).toEqual(["gh", "pr", "view"]);
      },
    );
  });

  it("uses gh when the stored credential is for another GitHub host", async () => {
    await withGithubHttp(
      { routes: [], account: githubAccount("ghe.corp.test"), runner: ghRunner },
      async ({ svc, run, requests }) => {
        await run(svc.readPr({ url: PR_URL }));

        expect(requests).toEqual([]);
      },
    );
  });
});

describe("GitHub HTTP errors", () => {
  it("maps a missing PR to not-found and keeps the token out of the detail", async () => {
    const routes = [
      graphqlRoute("statusCheckRollup", () =>
        json({
          data: { repository: { pullRequest: null } },
          errors: [{ type: "NOT_FOUND", message: `No PR for ${TOKEN}` }],
        }),
      ),
    ];
    await withGithubHttp({ routes }, async ({ svc, run }) => {
      const error = await run(Effect.flip(svc.readPr({ url: PR_URL })));

      expect(error.reason).toBe("not-found");
      expect(error.detail).not.toContain(TOKEN);
      expect(error.detail).toContain("[redacted]");
    });
  });

  it("redacts the token from network failures", async () => {
    const routes: ReadonlyArray<Route> = [
      {
        method: "POST",
        match: /graphql$/,
        reply: () => {
          throw new Error(`socket closed while sending Bearer ${TOKEN}`);
        },
      },
    ];
    await withGithubHttp({ routes }, async ({ svc, run }) => {
      const error = await run(Effect.flip(svc.readPr({ url: PR_URL })));

      expect(error.reason).toBe("command-failed");
      expect(error.detail).not.toContain(TOKEN);
    });
  });

  it("asks the user to reconnect when GitHub rejects the credential", async () => {
    const routes = [graphqlRoute("statusCheckRollup", () => json({ message: "Bad creds" }, 401))];
    await withGithubHttp({ routes }, async ({ svc, run }) => {
      const error = await run(Effect.flip(svc.readPr({ url: PR_URL })));

      expect(error.detail).toContain("Reconnect in Settings");
    });
  });
});
