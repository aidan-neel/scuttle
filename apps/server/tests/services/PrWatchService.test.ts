import { describe, expect, it } from "bun:test";
import { PrWatchId } from "@scuttle/shared/ids";
import { dispatchPrWatchMcpTool } from "../../src/mcp/prWatchMcpTools.ts";
import { handlePrWatchApiRequest } from "../../src/prWatchRoutes.ts";
import { parsePrUrl } from "../../src/services/prWatch/prPolling.ts";
import * as PrWatchService from "../../src/services/PrWatchService.ts";
import {
  PROJECT_ID,
  THREAD_ID,
  PR_URL,
  withHarness,
  ghCheck,
  makeGhPr,
} from "../support/prWatchHarness.ts";

describe("parsePrUrl", () => {
  it("parses GitHub/GitLab URLs and rejects invalid ones", () => {
    expect(parsePrUrl(PR_URL)).toMatchObject({
      forge: "github",
      repo: "acme/widgets",
      number: 42,
      url: PR_URL,
    });
    expect(parsePrUrl(`${PR_URL}/checks?foo=1`)).toMatchObject({
      forge: "github",
      repo: "acme/widgets",
      number: 42,
    });
    expect(
      parsePrUrl("https://gitlab.com/group/sub/widgets/-/merge_requests/17/diffs"),
    ).toMatchObject({ forge: "gitlab", repo: "group/sub/widgets", number: 17 });
    for (const bad of [
      "",
      "https://github.com/acme/widgets/issues/42",
      "ftp://github.com/acme/widgets/pull/42",
      "https://gitlab.com/onlyone/-/merge_requests/1",
    ])
      expect(parsePrUrl(bad)).toBeNull();
  });
});

describe("PrWatchService", () => {
  it("creates, persists, and lists watches in SQLite across restarts", async () => {
    await withHarness(
      () => ({ exitCode: 0, stdout: makeGhPr() }),
      async (h) => {
        const created = await h.run(
          h.svc.watch({ threadId: THREAD_ID, url: PR_URL, until: "merged" }),
        );
        expect(created).toMatchObject({
          repo: "acme/widgets",
          number: 42,
          until: "merged",
          status: "watching",
        });
        expect(h.events.some((e) => e.kind === "prWatch.updated")).toBe(true);
        const fresh = h.makeFreshRuntime();
        try {
          expect(
            await fresh.runPromise(
              fresh.runSync(PrWatchService.PrWatchService).listWatches(THREAD_ID),
            ),
          ).toMatchObject([{ id: created.id, until: "merged" }]);
        } finally {
          await fresh.dispose();
        }
      },
    );
  });

  it("wakes on newly failing check and never double-wakes on identical poll or restart", async () => {
    const pr = makeGhPr({ statusCheckRollup: [ghCheck("test", "COMPLETED", "FAILURE", "555")] });
    await withHarness(
      (argv) => (argv[1] === "pr" ? { exitCode: 0, stdout: pr } : { exitCode: 0, stdout: "[]" }),
      async (h) => {
        const watch = await h.watchAndPoll(PR_URL);
        expect(watch.lastWakeReason).toContain("CI check(s) failed: test");
        expect(h.dispatched).toHaveLength(1);
        expect(h.dispatched[0]?.mode).toBe("queue");
        expect(h.dispatched[0]?.prompt).toContain("Failing checks: test");
        await h.poll(watch.id);
        expect(h.dispatched).toHaveLength(1);
        const restarted = h.makeFreshRuntime();
        try {
          await restarted.runPromise(restarted.runSync(PrWatchService.PrWatchService).pollAll());
          expect(h.dispatched).toHaveLength(1);
        } finally {
          await restarted.dispose();
        }
      },
    );
  });

  it("wakes on new review comments (including inline comments) and merge conflicts", async () => {
    let inline: ReadonlyArray<Record<string, unknown>> = [];
    const oldComment = {
      id: "c1",
      author: { login: "alice" },
      body: "Old",
      createdAt: "2026-11-27T11:00:00Z",
    };
    let pr = makeGhPr({ comments: [oldComment] });
    await withHarness(
      (argv) =>
        argv[1] === "pr"
          ? { exitCode: 0, stdout: pr }
          : { exitCode: 0, stdout: JSON.stringify(inline) },
      async (h) => {
        const watch = await h.watchAndPoll(PR_URL, "merged");
        expect(h.dispatched).toHaveLength(0);
        inline = [
          {
            id: 99,
            user: { login: "bob" },
            body: "Handle null",
            path: "src/index.ts",
            line: 14,
            created_at: "2026-11-27T12:05:00Z",
          },
        ];
        pr = makeGhPr({ mergeable: "CONFLICTING", comments: [oldComment] });
        const polled = await h.poll(watch.id);
        expect(h.dispatched).toHaveLength(1);
        expect(polled.lastWakeReason).toContain("1 new review comment(s) from bob");
        expect(polled.lastWakeReason).toContain("PR has merge conflicts");
        expect(h.dispatched[0]?.prompt).toContain("src/index.ts:14");
      },
    );
  });

  it("auto-settles on checks passing when until='checks', and stays watching until merged when until='merged'", async () => {
    let pr = makeGhPr({ statusCheckRollup: [ghCheck("lint", "IN_PROGRESS", null)] });
    await withHarness(
      (argv) => (argv[1] === "pr" ? { exitCode: 0, stdout: pr } : { exitCode: 0, stdout: "[]" }),
      async (h) => {
        const cw = await h.watchAndPoll(PR_URL, "checks");
        expect(cw.status).toBe("watching");
        pr = makeGhPr({ statusCheckRollup: [ghCheck("lint", "COMPLETED", "SUCCESS")] });
        expect(await h.poll(cw.id)).toMatchObject({
          status: "settled",
          lastWakeReason: "All CI checks passed",
        });

        const url43 = "https://github.com/acme/widgets/pull/43";
        pr = makeGhPr({
          number: 43,
          url: url43,
          statusCheckRollup: [ghCheck("lint", "IN_PROGRESS", null)],
        });
        const mw = await h.watchAndPoll(url43, "merged");
        pr = makeGhPr({
          number: 43,
          url: url43,
          statusCheckRollup: [ghCheck("lint", "COMPLETED", "SUCCESS")],
        });
        expect((await h.poll(mw.id)).status).toBe("watching");
        pr = makeGhPr({ number: 43, url: url43, state: "MERGED" });
        expect(await h.poll(mw.id)).toMatchObject({
          status: "settled",
          lastWakeReason: "PR merged",
        });
        expect(h.dispatched).toHaveLength(3);
      },
    );
  });

  it("tails CI failure logs, reruns failed checks, and supports HTTP routes, MCP tools, and GitLab", async () => {
    const glabMr = JSON.stringify({
      iid: 12,
      title: "GitLab MR",
      web_url: "https://gitlab.com/group/app/-/merge_requests/12",
      state: "opened",
      sha: "deadbeef",
      source_branch: "feat/gl",
      target_branch: "main",
      merge_status: "can_be_merged",
      head_pipeline: {
        id: 88,
        status: "running",
        jobs: [{ id: 881, name: "rspec", status: "running" }],
      },
      notes: [],
      updated_at: "2026-11-27T12:00:00Z",
    });
    await withHarness(
      (argv) => {
        if (argv[0] === "gh" && argv[1] === "pr")
          return {
            exitCode: 0,
            stdout: makeGhPr({
              statusCheckRollup: [
                ghCheck("unit-tests", "COMPLETED", "FAILURE", "777"),
                ghCheck("build", "COMPLETED", "FAILURE", "777"),
              ],
            }),
          };
        if (argv[0] === "gh" && argv[1] === "api") return { exitCode: 0, stdout: "[]" };
        if (argv[0] === "gh" && argv[1] === "run" && argv[2] === "view")
          return { exitCode: 0, stdout: "line 1\nline 2\nline 3\nline 4\nline 5\n" };
        if (argv[0] === "gh" && argv[1] === "run" && argv[2] === "rerun")
          return { exitCode: 0, stdout: "ok" };
        if (argv[0] === "glab" && argv[1] === "mr") return { exitCode: 0, stdout: glabMr };
        return { exitCode: 1, stdout: "", stderr: "not found" };
      },
      async (h) => {
        const logs = await h.run(h.svc.getCiLogs({ url: PR_URL, tailLines: 2 }));
        expect(logs.checks).toHaveLength(2);
        expect(logs.checks[0]?.log).toBe("line 4\nline 5");
        expect(h.cliCalls.filter((c) => c[1] === "run" && c[2] === "view")).toHaveLength(1);
        expect((await h.run(h.svc.rerunCi({ url: PR_URL }))).rerunRunIds).toEqual(["777"]);

        const callHttp = async (method: string, path: string, body?: unknown) => {
          const req = new Request(`http://scuttle.test${path}`, {
            method,
            ...(body !== undefined
              ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }
              : {}),
          });
          const res = await h.run(handlePrWatchApiRequest(req, new URL(req.url)));
          const text = await res!.text();
          return { status: res!.status, json: text ? JSON.parse(text) : null };
        };
        const created = await callHttp("POST", "/api/pr-watches", {
          threadId: THREAD_ID,
          url: "https://gitlab.com/group/app/-/merge_requests/12",
        });
        expect(created.status).toBe(201);
        expect(
          (await callHttp("POST", `/api/pr-watches/${created.json.id}/poll`)).json.lastSnapshot,
        ).toMatchObject({ forge: "gitlab", pendingChecks: 1 });

        const ctx = { threadId: THREAD_ID, projectId: PROJECT_ID, createdAt: 0, lastSeenAt: 0 };
        const guard = { assertThread: () => undefined };
        expect(
          await dispatchPrWatchMcpTool("scuttle_pr_list_watches", {}, ctx, h.svc, guard),
        ).toMatchObject({ watches: [{ forge: "gitlab", repo: "group/app", number: 12 }] });
        expect(
          await dispatchPrWatchMcpTool(
            "scuttle_pr_ci_logs",
            { url: PR_URL, tailLines: 1 },
            ctx,
            h.svc,
            guard,
          ),
        ).toMatchObject({
          checks: [
            { name: "unit-tests", log: "line 5" },
            { name: "build", log: "line 5" },
          ],
        });
        expect((await callHttp("DELETE", `/api/pr-watches/${created.json.id}`)).status).toBe(204);
        expect(
          (await callHttp("DELETE", `/api/pr-watches/${PrWatchId.make("missing")}`)).status,
        ).toBe(404);
      },
    );
  });

  it("detects new failure on new headSha even if same check name failed on previous commit", async () => {
    let sha = "sha-1";
    await withHarness(
      (argv) =>
        argv[1] === "pr"
          ? {
              exitCode: 0,
              stdout: makeGhPr({
                headRefOid: sha,
                statusCheckRollup: [ghCheck("test", "COMPLETED", "FAILURE")],
              }),
            }
          : { exitCode: 0, stdout: "[]" },
      async (h) => {
        const w = await h.watchAndPoll(PR_URL, "checks");
        expect(h.dispatched).toHaveLength(1);
        expect((await h.poll(w.id)).lastSnapshot?.headSha).toBe("sha-1");
        expect(h.dispatched).toHaveLength(1);
        sha = "sha-2";
        expect((await h.poll(w.id)).lastWakeReason).toBe("CI check(s) failed: test");
        expect(h.dispatched).toHaveLength(2);
      },
    );
  });

  it("wakes and settles on the first poll when checks are already green", async () => {
    await withHarness(
      (argv) =>
        argv[1] === "pr" ? { exitCode: 0, stdout: makeGhPr() } : { exitCode: 0, stdout: "[]" },
      async (h) => {
        const watch = await h.watchAndPoll(PR_URL, "checks");
        expect(watch).toMatchObject({
          status: "settled",
          lastWakeReason: "All CI checks passed",
        });
        expect(h.dispatched).toHaveLength(1);
        expect(h.dispatched[0]?.prompt).toContain("All CI checks passed");
        expect(h.dispatched[0]?.prompt).toContain("Next steps:");
      },
    );
  });

  it("wakes again on re-watch of the same commit while keeping review comment baseline", async () => {
    let comments: Array<Record<string, unknown>> = [];
    await withHarness(
      (argv) =>
        argv[1] === "pr"
          ? { exitCode: 0, stdout: makeGhPr() }
          : { exitCode: 0, stdout: JSON.stringify(comments) },
      async (h) => {
        const first = await h.watchAndPoll(PR_URL, "checks");
        expect(first.status).toBe("settled");
        expect(h.dispatched).toHaveLength(1);

        // A comment arrives after settle, before switching to until: "merged"
        comments = [
          {
            id: 901,
            body: "Please also cover the edge case.",
            user: { login: "reviewer" },
            created_at: "2026-11-27T12:05:00Z",
          },
        ];
        const rewatchingMerged = await h.run(
          h.svc.watch({ threadId: THREAD_ID, url: PR_URL, until: "merged" }),
        );
        expect(rewatchingMerged.status).toBe("watching");
        expect(rewatchingMerged.lastWakeReason).toBeUndefined();

        const commentPoll = await h.poll(rewatchingMerged.id);
        expect(commentPoll.status).toBe("watching");
        expect(commentPoll.lastWakeReason).toBe("1 new review comment(s) from reviewer");
        expect(h.dispatched).toHaveLength(2);
        expect(h.dispatched[1]?.prompt).toContain("Please also cover the edge case.");

        // Re-watching the same commit with until: "checks" still wakes and settles
        const rewatchingChecks = await h.run(
          h.svc.watch({ threadId: THREAD_ID, url: PR_URL, until: "checks" }),
        );
        const checksPoll = await h.poll(rewatchingChecks.id);
        expect(checksPoll).toMatchObject({
          status: "settled",
          lastWakeReason: "All CI checks passed",
        });
        expect(h.dispatched).toHaveLength(3);
      },
    );
  });

  it("preserves state on failed wake dispatch, retries, and settles without double-waking", async () => {
    let checks = [ghCheck("lint", "IN_PROGRESS", null)];
    let failDispatch = false;
    await withHarness(
      (argv) =>
        argv[1] === "pr"
          ? { exitCode: 0, stdout: makeGhPr({ statusCheckRollup: checks }) }
          : { exitCode: 0, stdout: "[]" },
      async (h) => {
        const watch = await h.watchAndPoll(PR_URL, "checks");
        expect(watch.status).toBe("watching");
        expect(watch.lastSnapshot?.pendingChecks).toBe(1);
        expect(h.dispatched).toHaveLength(0);

        checks = [ghCheck("lint", "COMPLETED", "SUCCESS")];
        failDispatch = true;
        const failed = await h.poll(watch.id);
        expect(failed.status).toBe("watching");
        expect(failed.lastSnapshot).toMatchObject({ pendingChecks: 1, passedChecks: 0 });
        expect(failed.lastWakeReason).toBeUndefined();
        expect(failed.lastError).toContain("Wake failed: queue unavailable");
        expect(h.dispatched).toHaveLength(0);

        failDispatch = false;
        const woke = await h.poll(watch.id);
        expect(woke).toMatchObject({
          status: "settled",
          lastWakeReason: "All CI checks passed",
        });
        expect(woke.lastError).toBeUndefined();
        expect(woke.lastSnapshot?.passedChecks).toBe(1);
        expect(h.dispatched).toHaveLength(1);

        const third = await h.poll(watch.id);
        expect(third).toMatchObject({
          status: "settled",
          lastWakeReason: "All CI checks passed",
        });
        expect(h.dispatched).toHaveLength(1);
      },
      { dispatchFailure: () => (failDispatch ? "queue unavailable" : undefined) },
    );
  });
});
