import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { boundDiff } from "../../src/services/gitForge/pullRequestSections.ts";
import { headMatches } from "../../src/services/gitForge/pullRequestMutations.ts";
import { makeGhPr, PR_URL, THREAD_ID, withHarness } from "../support/prWatchHarness.ts";

const HEAD = "abc1234567890";

const THREADS = JSON.stringify({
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
                nodes: [
                  { author: { login: "rev" }, body: "Rename this.", createdAt: "2026-12-01" },
                ],
              },
            },
            {
              id: "PRRT_done",
              isResolved: true,
              isOutdated: true,
              path: "src/b.ts",
              line: null,
              comments: { nodes: [] },
            },
          ],
        },
      },
    },
  },
});

type Reply = { readonly exitCode: number; readonly stdout: string; readonly stderr?: string };

const fakeGh =
  (pr: Record<string, unknown> = {}, diff = "diff --git a/x b/x\n+line\n") =>
  (argv: ReadonlyArray<string>): Reply => {
    const [, group, action] = argv;
    if (group === "pr" && action === "view") {
      const body = argv.at(-1) === "body";
      return { exitCode: 0, stdout: body ? JSON.stringify({ body: "PR body" }) : makeGhPr(pr) };
    }
    if (group === "pr" && action === "diff") return { exitCode: 0, stdout: diff };
    if (group === "api" && action === "graphql") {
      const read = argv.some((arg) => arg.startsWith("query=query"));
      return { exitCode: 0, stdout: read ? THREADS : "{}" };
    }
    if (group === "api") return { exitCode: 0, stdout: "[]" };
    return { exitCode: 0, stdout: "" };
  };

const mutating = (calls: ReadonlyArray<ReadonlyArray<string>>) =>
  calls.filter(
    (argv) =>
      !(argv[1] === "pr" && argv[2] === "view") &&
      !(argv[1] === "api" && argv[2] === "repos/acme/widgets/pulls/42/comments"),
  );

describe("PR links", () => {
  it("links a PR to a thread without watching it, and keeps one row per PR", async () => {
    await withHarness(fakeGh(), async ({ run, svc }) => {
      const link = await run(svc.linkPr({ threadId: THREAD_ID, url: PR_URL }));
      await run(svc.linkPr({ threadId: THREAD_ID, url: `${PR_URL}/files` }));
      expect(link).toMatchObject({ repo: "acme/widgets", number: 42, title: "feat: add PR watch" });
      expect(await run(svc.listLinks(THREAD_ID))).toHaveLength(1);
      expect(await run(svc.listWatches(THREAD_ID))).toEqual([]);
    });
  });

  it("links a watched PR and keeps the link after unwatching", async () => {
    await withHarness(fakeGh(), async ({ run, svc }) => {
      const watch = await run(svc.watch({ threadId: THREAD_ID, url: PR_URL }));
      await run(svc.unwatch(watch.id));
      const links = await run(svc.listLinks(THREAD_ID));
      expect(links.map((link) => link.number)).toEqual([42]);
    });
  });

  it("unlinks by number and resolves later reads from the saved link", async () => {
    await withHarness(fakeGh(), async ({ run, svc, cliCalls }) => {
      await run(svc.linkPr({ threadId: THREAD_ID, url: PR_URL }));
      cliCalls.length = 0;
      await run(svc.readPr({ threadId: THREAD_ID, number: 42 }));
      expect(cliCalls[0]).toContain("acme/widgets");
      expect(await run(svc.unlinkPr({ threadId: THREAD_ID, number: 7 }))).toBe(0);
      expect(await run(svc.unlinkPr({ threadId: THREAD_ID, number: 42 }))).toBe(1);
      expect(await run(svc.listLinks(THREAD_ID))).toEqual([]);
    });
  });

  it("creates the links table idempotently", () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    applyScuttleMigrations(db);
    const table = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pr_thread_links'",
      )
      .get();
    expect(table?.name).toBe("pr_thread_links");
  });
});

describe("reading PR sections", () => {
  it("returns head, mergeability, and the unresolved thread count by default", async () => {
    await withHarness(fakeGh(), async ({ run, svc }) => {
      const read = await run(svc.readPrSections({ threadId: THREAD_ID, url: PR_URL }));
      expect(read).toMatchObject({
        headSha: HEAD,
        mergeability: "mergeable",
        unresolvedThreads: 1,
        checks: { passed: 1, pending: 0, failed: [] },
      });
      expect(read.reviewThreads).toBeUndefined();
      expect(read.diff).toBeUndefined();
    });
  });

  it("adds body, unresolved review threads with IDs, and the diff when asked", async () => {
    await withHarness(fakeGh(), async ({ run, svc }) => {
      const read = await run(
        svc.readPrSections({ url: PR_URL, include: ["body", "threads", "diff"] }),
      );
      expect(read.body).toBe("PR body");
      expect(read.reviewThreads?.map((thread) => thread.id)).toEqual(["PRRT_open"]);
      expect(read.diff).toEqual({ patch: "diff --git a/x b/x\n+line\n", truncated: false });
      const all = await run(
        svc.readPrSections({ url: PR_URL, include: ["threads"], includeResolved: true }),
      );
      expect(all.reviewThreads).toHaveLength(2);
    });
  });

  it("cuts a long diff at a line break and marks it truncated", () => {
    const patch = `${"a".repeat(30)}\n${"b".repeat(30)}\n`;
    expect(boundDiff(patch, 40)).toEqual({ patch: "a".repeat(30), truncated: true });
  });
});

describe("merging a PR", () => {
  it("refuses when the head moved from expectedHeadSha and runs no merge", async () => {
    await withHarness(fakeGh(), async ({ run, svc, cliCalls }) => {
      const exit = await run(
        Effect.flip(svc.mergePr({ url: PR_URL, expectedHeadSha: "fffffff1234" })),
      );
      expect(exit.reason).toBe("conflict");
      expect(exit.message).toContain(`is now ${HEAD}`);
      expect(mutating(cliCalls)).toEqual([]);
    });
  });

  it("merges with the chosen method pinned to the head and never passes --admin", async () => {
    await withHarness(fakeGh(), async ({ run, svc, cliCalls }) => {
      const result = await run(
        svc.mergePr({ url: PR_URL, expectedHeadSha: HEAD.slice(0, 7), method: "rebase" }),
      );
      expect(result).toMatchObject({ state: "merged", method: "rebase", headSha: HEAD });
      const [merge] = mutating(cliCalls);
      expect(merge).toEqual([
        "gh",
        "pr",
        "merge",
        "42",
        "-R",
        "acme/widgets",
        "--rebase",
        "--match-head-commit",
        HEAD,
      ]);
      expect(cliCalls.flat()).not.toContain("--admin");
    });
  });

  it("turns on auto-merge instead of merging now when auto is set", async () => {
    await withHarness(fakeGh(), async ({ run, svc, cliCalls }) => {
      const result = await run(svc.mergePr({ url: PR_URL, expectedHeadSha: HEAD, auto: true }));
      expect(result.state).toBe("auto-merge");
      expect(mutating(cliCalls)[0]).toContain("--auto");
      expect(mutating(cliCalls)[0]).toContain("--squash");
    });
  });

  it("refuses a conflicting or draft PR", async () => {
    await withHarness(fakeGh({ mergeable: "CONFLICTING" }), async ({ run, svc, cliCalls }) => {
      const error = await run(Effect.flip(svc.mergePr({ url: PR_URL, expectedHeadSha: HEAD })));
      expect(error.message).toContain("conflicts with main");
      expect(mutating(cliCalls)).toEqual([]);
    });
    await withHarness(fakeGh({ isDraft: true }), async ({ run, svc }) => {
      const error = await run(Effect.flip(svc.mergePr({ url: PR_URL, expectedHeadSha: HEAD })));
      expect(error.message).toContain("is a draft");
    });
  });

  it("accepts only a head prefix of at least seven characters", () => {
    expect(headMatches(HEAD, "abc1234")).toBe(true);
    expect(headMatches(HEAD, "ABC1234567890")).toBe(true);
    expect(headMatches(HEAD, "abc12")).toBe(false);
    expect(headMatches("", "abc1234")).toBe(false);
  });
});

describe("updating, responding to, and reviewing a PR", () => {
  it("edits the title and moves the PR back to draft", async () => {
    await withHarness(fakeGh(), async ({ run, svc, cliCalls }) => {
      await run(svc.updatePr({ url: PR_URL, title: "New title", ready: false }));
      expect(mutating(cliCalls)).toEqual([
        ["gh", "pr", "edit", "42", "-R", "acme/widgets", "--title", "New title"],
        ["gh", "pr", "ready", "42", "-R", "acme/widgets", "--undo"],
      ]);
      const error = await run(Effect.flip(svc.updatePr({ url: PR_URL })));
      expect(error.reason).toBe("invalid");
    });
  });

  it("replies to and resolves a review thread, or comments on the PR", async () => {
    await withHarness(fakeGh(), async ({ run, svc, cliCalls }) => {
      const result = await run(
        svc.respondPr({ url: PR_URL, reviewThreadId: "PRRT_open", body: "Done.", resolved: true }),
      );
      expect(result).toMatchObject({ replied: true, resolved: true });
      const [reply, resolve] = mutating(cliCalls);
      expect(reply?.find((arg) => arg.startsWith("query="))).toContain(
        "addPullRequestReviewThreadReply",
      );
      expect(reply).toContain("body=Done.");
      expect(resolve?.find((arg) => arg.startsWith("query="))).toContain("resolveReviewThread");
      cliCalls.length = 0;
      await run(svc.respondPr({ url: PR_URL, body: "Thanks!" }));
      expect(mutating(cliCalls)).toEqual([
        ["gh", "pr", "comment", "42", "-R", "acme/widgets", "--body", "Thanks!"],
      ]);
      const error = await run(Effect.flip(svc.respondPr({ url: PR_URL, resolved: true })));
      expect(error.message).toContain("reviewThreadId");
    });
  });

  it("needs expectedHeadSha to approve and posts line comments pinned to the head", async () => {
    await withHarness(fakeGh(), async ({ run, svc, cliCalls }) => {
      const missing = await run(Effect.flip(svc.reviewPr({ url: PR_URL, event: "APPROVE" })));
      expect(missing.message).toContain("expectedHeadSha");
      await run(
        svc.reviewPr({
          url: PR_URL,
          event: "REQUEST_CHANGES",
          expectedHeadSha: HEAD,
          body: "A few fixes.",
          comments: [{ path: "src/a.ts", line: 4, startLine: 2, body: "Off by one." }],
        }),
      );
      const [review] = mutating(cliCalls);
      expect(review).toEqual([
        "gh",
        "api",
        "-X",
        "POST",
        "repos/acme/widgets/pulls/42/reviews",
        "-f",
        "event=REQUEST_CHANGES",
        "-f",
        `commit_id=${HEAD}`,
        "-f",
        "body=A few fixes.",
        "-f",
        "comments[][path]=src/a.ts",
        "-F",
        "comments[][line]=4",
        "-f",
        "comments[][side]=RIGHT",
        "-F",
        "comments[][start_line]=2",
        "-f",
        "comments[][body]=Off by one.",
      ]);
      const moved = await run(
        Effect.flip(svc.reviewPr({ url: PR_URL, event: "APPROVE", expectedHeadSha: "0000000" })),
      );
      expect(moved.reason).toBe("conflict");
    });
  });
});
