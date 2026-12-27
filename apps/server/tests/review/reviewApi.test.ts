import { afterEach, beforeEach, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import {
  type PullRequestReviewTarget,
  type ServerPushEvent,
  ReviewSettings,
  ReviewDetail,
  ReviewSummary,
  ReviewFinding,
  ReviewMessage,
  AutoReviewCheckResult,
  PostReviewToPrResult,
  type UpdateReviewSettingsInput,
  type CreateReviewInput,
  type UpdateFindingInput,
  type ReviewChatInput,
} from "@scuttle/contracts";
import { makeAppLayer } from "../../src/appLayer.ts";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { EventBus } from "../../src/services/EventBus.ts";
import { readGitForgeOptions } from "../../src/services/GitForgeService.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { runCommand, type CommandRunner } from "../../src/services/gitForge/processRunner.ts";
import { AutoReviewWatcher } from "../../src/services/review/AutoReviewWatcher.ts";
import type { ReviewCall, ReviewRunner } from "../../src/services/review/reviewModel.ts";
import { removeDir } from "../support/removeDir.ts";

const reviewApi = (origin: string) => {
  const json = async <A>(
    schema: Schema.Decoder<A>,
    path: string,
    method = "GET",
    body?: unknown,
  ) => {
    const response = await fetch(origin + "/api/" + path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok)
      throw new Error(`${method} ${path} failed ${response.status} ${await response.text()}`);
    return Schema.decodeUnknownSync(schema)(await response.json());
  };
  return {
    getReviewSettings: () => json(ReviewSettings, "review-settings"),
    updateReviewSettings: (input: UpdateReviewSettingsInput) =>
      json(ReviewSettings, "review-settings", "PUT", input),
    runAutoReviewCheck: () => json(AutoReviewCheckResult, "review-settings/check-now", "POST"),
    createReview: (input: CreateReviewInput) => json(ReviewSummary, "reviews", "POST", input),
    getReview: (id: string) => json(ReviewDetail, `reviews/${id}`),
    listReviews: (query?: { projectId: string; status: string; limit: number }) =>
      json(
        Schema.Array(ReviewSummary),
        query
          ? `reviews?projectId=${query.projectId}&status=${query.status}&limit=${query.limit}`
          : "reviews",
      ),
    updateFinding: (id: string, findingId: string, input: UpdateFindingInput) =>
      json(ReviewFinding, `reviews/${id}/findings/${findingId}`, "PATCH", input),
    sendReviewChat: (id: string, input: ReviewChatInput) =>
      json(ReviewMessage, `reviews/${id}/chat`, "POST", input),
    rerunReview: (id: string, input?: { instructions: string; mode: string }) =>
      json(ReviewSummary, `reviews/${id}/rerun`, "POST", input),
    cancelReview: (id: string) => json(ReviewSummary, `reviews/${id}/cancel`, "POST"),
    postReviewToPr: (id: string) => json(PostReviewToPrResult, `reviews/${id}/post-pr`, "POST"),
    deleteReview: async (id: string) =>
      expect((await fetch(`${origin}/api/reviews/${id}`, { method: "DELETE" })).status).toBe(204),
  };
};

const modelSelection = {
  providerId: ProviderId.make("test"),
  providerKind: "codex",
  model: "review-model",
} as const;
const target = { kind: "uncommitted", stagedOnly: false } as const;
const pull: PullRequestReviewTarget = {
  kind: "pull_request",
  owner: "sample",
  repo: "repo",
  title: "Fix",
  prNumber: 12,
  url: "https://github.com/sample/repo/pull/12",
  headBranch: "fix",
  baseBranch: "main",
};
const patch =
  "diff --git a/main.ts b/main.ts\n--- a/main.ts\n+++ b/main.ts\n@@ -1 +1 @@\n-ok();\n+debugger;\n";
const makeForge = () => {
  const state = {
    head: "a".repeat(40),
    draft: false,
    open: true,
    comments: new Array<{ id: number; body: string }>(),
    posts: new Array<string>(),
    calls: new Array<string>(),
    previous: "",
  };
  const runner: CommandRunner = (argv, options) => {
    if (argv[0] !== "gh") return runCommand(argv, options);
    const path = argv[2] ?? "";
    state.calls.push(path);
    const pr = {
      number: 12,
      title: "Fix",
      draft: state.draft,
      head: { ref: "fix", sha: state.head },
      base: { ref: "main", sha: "b".repeat(40) },
    };
    const ok = (stdout: string) =>
      Effect.succeed({ stdout, stderr: "", exitCode: 0, timedOut: false });
    if (argv.includes("--input")) {
      state.posts.push(readFileSync(argv[argv.indexOf("--input") + 1]!, "utf8"));
      return ok("{}");
    }
    if (argv[1] === "pr" && path === "diff") return ok(patch);
    if (path.endsWith("pulls/12")) return ok(JSON.stringify(pr));
    if (path.includes("pulls?")) return ok(JSON.stringify([state.open ? [pr] : []]));
    if (path.includes("/contents/")) return ok("debugger;");
    if (path.includes("reviews?")) return ok(state.previous);
    if (path.includes("comments?"))
      return ok(
        argv.includes("--jq")
          ? ""
          : JSON.stringify([path.includes("/issues/") ? state.comments : []]),
      );
    throw new Error(`Unexpected command ${argv.join(" ")}`);
  };
  return { state, runner };
};
const start = async (root: string, forge: ReturnType<typeof makeForge>, polling = false) => {
  const calls: ReviewCall[] = [];
  const reviewRunner: ReviewRunner = (call) => {
    calls.push(call);
    if (call.prompt.includes("please wait")) return Effect.never;
    if (call.role === "chat") return Effect.succeed("See main.ts line 1.");
    if (call.role === "verify")
      return Effect.succeed(
        JSON.stringify({
          verdicts: [
            { index: 0, status: "verified", evidence: "The debugger interrupts execution." },
          ],
        }),
      );
    return Effect.succeed('{"findings":[]}');
  };
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      { dataDir: root, dbPath: join(root, "test.db"), seedCwdProject: false },
      { ...readGitForgeOptions({}), runner: forge.runner },
      undefined,
      undefined,
      { reviewRunner, enablePrWatchPolling: polling },
    ),
  );
  const events: ServerPushEvent[] = [];
  const unsubscribe = (await runtime.runPromise(EventBus)).subscribe((event) => events.push(event));
  const projects = await runtime.runPromise(ProjectService);
  const project =
    (await runtime.runPromise(projects.list()))[0] ??
    (await runtime.runPromise(projects.create({ path: join(root, "repo") })));
  const watcher = await runtime.runPromise(AutoReviewWatcher);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) =>
      (await runtime.runPromise(handleApiRequest(request, new URL(request.url)))) ??
      new Response(null, { status: 404 }),
  });
  const api = reviewApi(server.url.origin);
  const finish = async (id: string) => {
    for (let i = 0; i < 300; i++) {
      const detail = await api.getReview(id);
      if (!["running", "queued"].includes(detail.review.status)) return detail;
      await Bun.sleep(5);
    }
    throw new Error("Review did not finish.");
  };
  const close = async () => {
    unsubscribe();
    await server.stop(true);
    await runtime.dispose();
  };
  return {
    api,
    events,
    projectId: project.id,
    finish,
    close,
    calls,
    origin: server.url.origin,
    turn: (id: string) => runtime.runPromise(watcher.notifyTurnCompleted(project.id, id)),
  };
};
let root: string;
let app: Awaited<ReturnType<typeof start>>;
let forge: ReturnType<typeof makeForge>;
const git = (...args: string[]) => {
  const result = Bun.spawnSync(["git", ...args], { cwd: join(root, "repo") });
  if (result.exitCode) throw new Error(result.stderr.toString());
};
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "review-api-"));
  mkdirSync(join(root, "repo"));
  git("init", "-b", "main");
  git("remote", "add", "origin", "https://github.com/sample/repo.git");
  writeFileSync(join(root, "repo", "main.ts"), "ok();\n");
  git("add", "main.ts");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "base",
    "--no-gpg-sign",
  );
  writeFileSync(join(root, "repo", "main.ts"), "debugger;\n");
  forge = makeForge();
  app = await start(root, forge);
});
afterEach(async () => {
  await app.close();
  removeDir(root);
});

it("serves review settings, stages, findings, chat, rerun, cancellation and deletion over HTTP", async () => {
  const { api, projectId, events, finish, calls } = app;
  expect(await api.getReviewSettings()).toMatchObject({
    autoReviewEnabled: false,
    mode: "flash",
    budget: "medium",
    modelSelection: null,
    verifierModelSelection: null,
    triggers: {
      onPrOpened: false,
      onNewCommits: false,
      onMention: true,
      mentionHandle: "@scuttle",
      skipDrafts: true,
      onTurnComplete: false,
    },
    posting: { postResultsToPr: true, maxInlineComments: 25, checkThreshold: "high" },
    pollIntervalMinutes: 2,
    excludedProjectIds: [],
    ignoredPaths: [],
    reportLowSeverity: false,
    guidelines: "",
  });
  expect((await api.runAutoReviewCheck()).checkedProjects).toBe(0);
  await api.updateReviewSettings({
    modelSelection,
    triggers: { mentionHandle: "@code" },
    posting: { maxInlineComments: 3 },
  });
  expect(events.some((event) => event.kind === "reviewSettings.updated")).toBeTrue();
  const { id, status } = await api.createReview({ projectId, target });
  expect(status).toBe("queued");
  const done = await finish(id);
  expect(done.review).toMatchObject({ status: "passed", findingCounts: { medium: 1, total: 1 } });
  expect(done.diffFiles[0]?.path).toBe("main.ts");
  expect([
    ...new Set(
      events.flatMap((event) => (event.kind === "review.upserted" ? [event.review.stage] : [])),
    ),
  ]).toEqual([
    "queued",
    "preparing",
    "inventory",
    "reviewing",
    "verifying",
    "consolidating",
    "completed",
  ]);
  expect(await api.listReviews({ projectId, status: "passed", limit: 1 })).toEqual([done.review]);
  const finding = done.findings[0]!;
  expect(finding.verificationStatus).toBe("verified");
  expect(
    await api.updateFinding(id, finding.id, { state: "dismissed", dismissReason: "intentional" }),
  ).toMatchObject({ state: "dismissed", dismissReason: "intentional" });
  expect(
    (await api.updateFinding(id, finding.id, { state: "open" })).dismissReason,
  ).toBeUndefined();
  await api.updateFinding(id, finding.id, { state: "fixed" });
  expect((await api.sendReviewChat(id, { message: "Why?" })).role).toBe("assistant");
  await api.sendReviewChat(id, { message: "Where?" });
  expect(calls.at(-1)?.prompt).toContain("Why?");
  expect(calls.at(-1)?.prompt).toContain("+debugger;");
  expect(calls.at(-1)?.prompt).toContain("Debug breakpoint");
  const next = await api.rerunReview(id, { mode: "spark", instructions: "please wait" });
  for (let i = 0; i < 100 && !calls.at(-1)?.prompt.includes("please wait"); i++)
    await Bun.sleep(10);
  expect(calls.at(-1)?.prompt).toContain("please wait");
  expect((await api.cancelReview(next.id)).status).toBe("cancelled");
  expect(calls.at(-1)?.signal.aborted).toBeTrue();
  expect((await api.sendReviewChat(id, { message: "retry", rerun: true })).content).toContain(
    "Queued",
  );
  expect(await api.listReviews()).toHaveLength(3);
  await app.close();
  app = await start(root, forge);
  expect(await app.api.getReviewSettings()).toMatchObject({
    triggers: { mentionHandle: "@code", onMention: true },
    posting: { maxInlineComments: 3, postResultsToPr: true },
  });
  const restored = await app.api.getReview(id);
  expect(restored.findings[0]?.state).toBe("fixed");
  expect(restored.messages).toHaveLength(6);
  await app.api.deleteReview(id);
  expect(
    app.events.some((event) => event.kind === "review.deleted" && event.reviewId === id),
  ).toBeTrue();
  expect((await fetch(`${app.origin}/api/reviews/${id}`)).status).toBe(404);
});

it("extracts staged and branch diffs with real git and rejects invalid requests", async () => {
  const { api, projectId, finish } = app;
  git("add", "main.ts");
  writeFileSync(join(root, "repo", "main.ts"), "different();\n");
  const staged = await api.createReview({
    projectId,
    modelSelection,
    target: { ...target, stagedOnly: true },
  });
  expect((await finish(staged.id)).diffFiles[0]?.patch).toContain("+debugger;");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "next",
    "--no-gpg-sign",
  );
  const branch = await api.createReview({
    projectId,
    modelSelection,
    target: { kind: "branch", baseRef: "HEAD~1", headRef: "HEAD" },
  });
  expect((await finish(branch.id)).review.status).toBe("passed");
  const response = await fetch(
    `${app.origin}/api/reviews/${branch.id}/findings/${(await api.getReview(staged.id)).findings[0]!.id}`,
    { method: "PATCH", body: '{"state":"fixed"}' },
  );
  expect(response.status).toBe(404);
  expect((await fetch(`${app.origin}/api/reviews?limit=-1`)).status).toBe(400);
  expect((await fetch(`${app.origin}/api/reviews`, { method: "POST", body: "{}" })).status).toBe(
    400,
  );
  expect(
    (
      await fetch(`${app.origin}/api/review-settings`, {
        method: "PUT",
        body: '{"pollIntervalMinutes":0}',
      })
    ).status,
  ).toBe(400);
});

it("posts verified GitHub comments once with hidden markers and a status", async () => {
  const { api, projectId, finish } = app;
  const review = await api.createReview({ projectId, target: pull, modelSelection });
  expect((await finish(review.id)).review.status).toBe("passed");
  expect((await api.postReviewToPr(review.id)).postedComments).toBe(1);
  expect((await api.postReviewToPr(review.id)).postedComments).toBe(0);
  expect(forge.state.posts).toHaveLength(2);
  expect(forge.state.posts[0]).toContain("<!-- scuttle-review:");
  expect(forge.state.posts[0]).toContain("<!-- scuttle-finding:");
  expect(forge.state.posts[0]).toContain('"line":1');
  expect(forge.state.posts[1]).toContain('"state":"success"');
  forge.state.previous = forge.state.posts[0]!;
  const next = await api.rerunReview(review.id);
  await finish(next.id);
  expect((await api.postReviewToPr(next.id)).postedComments).toBe(0);
  expect(forge.state.posts.filter((post) => post.includes("scuttle-review"))).toHaveLength(1);
});

it("baselines existing PRs, ignores code, persists dedup over restart, and handles PR, head and turn events", async () => {
  const { api, projectId } = app;
  await api.updateReviewSettings({
    autoReviewEnabled: true,
    modelSelection,
    triggers: { onPrOpened: true, onNewCommits: true, onTurnComplete: true },
    posting: { postResultsToPr: false },
  });
  forge.state.comments.push({ id: 1, body: "@scuttle old" });
  expect((await api.runAutoReviewCheck()).queuedReviews).toEqual([]);
  forge.state.comments.push({ id: 2, body: "\x60@scuttle\x60" });
  expect((await api.runAutoReviewCheck()).queuedReviews).toEqual([]);
  forge.state.comments.push({ id: 3, body: "@recoder focus on tests" });
  const [id] = (await api.runAutoReviewCheck()).queuedReviews;
  expect((await app.finish(id!)).review).toMatchObject({
    trigger: "auto_mention",
    instructions: "focus on tests",
    status: "passed",
  });
  const turns = (await Promise.all([app.turn("turn1"), app.turn("turn1")])).filter(
    (id) => id !== null,
  );
  expect(turns).toHaveLength(1);
  expect((await app.finish(turns[0]!)).review.trigger).toBe("auto_turn");
  await app.close();
  app = await start(root, forge);
  expect(await app.turn("turn1")).toBeNull();
  expect((await app.api.runAutoReviewCheck()).queuedReviews).toEqual([]);
  forge.state.head = "c".repeat(40);
  const [head] = (await app.api.runAutoReviewCheck()).queuedReviews;
  expect((await app.finish(head!)).review.trigger).toBe("auto_new_commits");
  forge.state.draft = true;
  forge.state.head = "d".repeat(40);
  expect((await app.api.runAutoReviewCheck()).queuedReviews).toEqual([]);
  expect(forge.state.posts).toHaveLength(0);
  await app.api.updateReviewSettings({ excludedProjectIds: [projectId] });
  expect((await app.api.runAutoReviewCheck()).checkedProjects).toBe(0);
});

it("queues newly opened PRs and posts automatically only when enabled", async () => {
  const { api, finish } = app;
  forge.state.open = false;
  await api.updateReviewSettings({
    autoReviewEnabled: true,
    modelSelection,
    triggers: { onPrOpened: true },
    posting: { maxInlineComments: 0, checkThreshold: "off" },
  });
  expect(forge.state.calls).toHaveLength(0);
  expect((await api.runAutoReviewCheck()).checkedProjects).toBe(1);
  forge.state.open = true;
  const [id] = (await api.runAutoReviewCheck()).queuedReviews;
  expect((await finish(id!)).review.trigger).toBe("auto_pr_opened");
  for (let i = 0; i < 100 && !forge.state.posts.length; i++) await Bun.sleep(10);
  expect(forge.state.posts).toHaveLength(1);
  expect(forge.state.posts[0]).toContain('"comments":[]');
  expect(forge.state.posts[0]).toContain("scuttle-finding");
});

it("wakes the poller on settings changes only when polling is enabled", async () => {
  await app.close();
  app = await start(root, forge, true);
  expect(forge.state.calls).toHaveLength(0);
  await app.api.updateReviewSettings({ autoReviewEnabled: true, modelSelection });
  for (let i = 0; i < 100 && !forge.state.calls.length; i++) await Bun.sleep(10);
  expect(forge.state.calls.some((path) => path.includes("pulls?"))).toBeTrue();
});

it("does not publish after a head change or read an unrelated repository", async () => {
  const { api, projectId, finish, origin } = app;
  const review = await api.createReview({ projectId, target: pull, modelSelection });
  expect((await finish(review.id)).review.status).toBe("passed");
  forge.state.head = "c".repeat(40);
  const response = await fetch(`${origin}/api/reviews/${review.id}/post-pr`, { method: "POST" });
  expect(response.status).toBe(400);
  expect(forge.state.posts).toHaveLength(0);
  const calls = forge.state.calls.length;
  const invalid = await api.createReview({
    projectId,
    target: { ...pull, owner: "other" },
    modelSelection,
  });
  expect((await finish(invalid.id)).review.status).toBe("failed");
  expect(forge.state.calls).toHaveLength(calls);
});
