import { describe, expect, it } from "bun:test";
import { formatWakePrompt } from "../../src/services/prWatch/prWatchHelpers.ts";
import { prSnapshot } from "../support/completionProbes.ts";
import { makeGhPr, PR_URL, withHarness } from "../support/prWatchHarness.ts";

const GREEN = makeGhPr({ baseRefName: "release/2.0" });
const reply = (pr: string) => (argv: ReadonlyArray<string>) => ({
  exitCode: 0,
  stdout: argv[1] === "pr" ? pr : "[]",
});
const behindBy = (count: number) => () => ({
  exitCode: 0,
  stdout: JSON.stringify({ behind_by: count }),
});

describe("a PR watch on a green PR", () => {
  it("says how far the base is behind the PR's own base branch", async () => {
    await withHarness(
      reply(GREEN),
      async (h) => {
        const watch = await h.watchAndPoll(PR_URL);

        expect(watch).toMatchObject({
          status: "settled",
          lastWakeReason: "CI checks are green, but the base is 3 commits behind release/2.0",
        });
        expect(h.dispatched[0]?.prompt).toContain("gh pr update-branch 42");
        expect(h.dispatched[0]?.prompt).not.toContain("All CI checks passed");
        expect(h.cliCalls.flat()).toContain(
          "repos/acme/widgets/compare/release%2F2.0...abc1234567890?per_page=1&page=2",
        );
      },
      { compare: behindBy(3) },
    );
  });

  it("reports all checks passed when the base is up to date", async () => {
    await withHarness(reply(GREEN), async (h) => {
      expect((await h.watchAndPoll(PR_URL)).lastWakeReason).toBe("All CI checks passed");
    });
  });

  it("reports merge conflicts instead of plain green, once", async () => {
    await withHarness(reply(makeGhPr({ mergeable: "CONFLICTING" })), async (h) => {
      expect((await h.watchAndPoll(PR_URL)).lastWakeReason).toBe(
        "CI checks are green, but the PR has merge conflicts with main",
      );
      expect(h.dispatched[0]?.prompt).toContain("Merge conflicts: inspect the conflicts");
    });
  });

  it("asks again while GitHub still works out whether the PR conflicts", async () => {
    let views = 0;
    await withHarness(
      (argv) => {
        if (argv[1] !== "pr") return { exitCode: 0, stdout: "[]" };
        views += 1;
        return {
          exitCode: 0,
          stdout: makeGhPr({ mergeable: views < 3 ? "UNKNOWN" : "CONFLICTING" }),
        };
      },
      async (h) => {
        expect((await h.watchAndPoll(PR_URL)).lastWakeReason).toContain("has merge conflicts");
      },
    );
  });

  it("does not claim a fresh base when the comparison fails", async () => {
    await withHarness(
      reply(GREEN),
      async (h) => {
        expect((await h.watchAndPoll(PR_URL)).lastWakeReason).toBe(
          "CI checks are green, but Scuttle could not check whether the base is behind release/2.0 (rate limited)",
        );
      },
      { compare: () => ({ exitCode: 1, stdout: "", stderr: "rate limited" }) },
    );
  });

  it("counts a GitLab merge request's diverged commits", async () => {
    const url = "https://gitlab.com/group/app/-/merge_requests/12";
    const mr = {
      iid: 12,
      title: "MR",
      web_url: url,
      state: "opened",
      source_branch: "feat",
      target_branch: "main",
      detailed_merge_status: "mergeable",
      head_pipeline: { id: 1, jobs: [{ id: 2, name: "test", status: "success" }] },
    };
    await withHarness(
      (argv) => ({
        exitCode: 0,
        stdout: JSON.stringify(argv[1] === "api" ? { diverged_commits_count: 1 } : mr),
      }),
      async (h) => {
        expect((await h.watchAndPoll(url)).lastWakeReason).toBe(
          "CI checks are green, but the base is 1 commit behind main",
        );
      },
    );
  });

  it("tells the reader not to merge on a stale run", () => {
    const next = prSnapshot(PR_URL, { base: { kind: "behind", commits: 2 } });
    const prompt = formatWakePrompt(undefined, next, ["stale"], true);
    expect(prompt).toContain("bring main into the branch");
  });
});
