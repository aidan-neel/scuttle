import { CdpBrowserEngine } from "../../src/services/browser/CdpBrowserEngine.ts";
import { CHROMIUM_TEST_TIMEOUT_MS } from "../support/chromium.ts";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ReviewDetail, ReviewProof, ReviewSummary, type ServerPushEvent } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { makeAppLayer } from "../../src/appLayer.ts";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { EventBus } from "../../src/services/EventBus.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import type { CheckResult } from "../../src/services/review/proof/proofRunner.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
const passed: CheckResult = { status: "passed", exitCode: 0, durationMs: 5, excerpt: "ok" };

const start = async (repo: string, root: string) => {
  const checks = { result: passed, runs: 0 };
  const browserEngine = new CdpBrowserEngine();
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      { dataDir: root, dbPath: ":memory:", seedCwdProject: false },
      undefined,
      undefined,
      undefined,
      {
        browserEngine,
        reviewRunner: () => Effect.succeed('{"findings":[]}'),
        proofRunner: () =>
          Effect.sync(() => {
            checks.runs += 1;
            return checks.result;
          }),
      },
    ),
  );
  const events: ServerPushEvent[] = [];
  (await runtime.runPromise(EventBus)).subscribe((event) => events.push(event));
  const projects = await runtime.runPromise(ProjectService);
  const project = await runtime.runPromise(projects.create({ path: repo }));
  const request = async (path: string, method = "GET", body?: unknown) => {
    const url = new URL(`http://scuttle.test/api/${path}`);
    const init = body === undefined ? { method } : { method, body: JSON.stringify(body) };
    const response = await runtime.runPromise(handleApiRequest(new Request(url.href, init), url));
    if (!response?.ok) throw new Error(`${method} ${path}: ${await response?.text()}`);
    return response.json();
  };
  const read = async (id: string) =>
    Schema.decodeUnknownSync(ReviewDetail)(await request(`reviews/${id}`));
  const proof = async (id: string, method = "GET", body?: unknown) =>
    Schema.decodeUnknownSync(ReviewProof)(await request(`reviews/${id}/proof`, method, body));
  const until = async <A>(
    load: () => Promise<A>,
    done: (value: A) => boolean,
    timeoutMs = CHROMIUM_TEST_TIMEOUT_MS - 5_000,
  ) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await load();
      if (done(value)) return value;
      await Bun.sleep(25);
    }
    throw new Error("Timed out.");
  };
  return {
    checks,
    events,
    read,
    proof,
    review: async () => {
      const { id } = Schema.decodeUnknownSync(ReviewSummary)(
        await request("reviews", "POST", {
          projectId: project.id,
          target: { kind: "uncommitted", stagedOnly: false },
          modelSelection: {
            providerId: ProviderId.make("test"),
            providerKind: "codex",
            model: "review-model",
          },
        }),
      );
      await until(
        () => read(id),
        ({ review }) => review.status === "passed",
      );
      return id;
    },
    settled: (id: string) =>
      until(
        () => proof(id),
        (now) => now.kind === "ready" && now.bundle.status !== "running",
      ),
    dispose: async () => {
      await runtime.dispose();
      await browserEngine.dispose();
    },
  };
};

let app: Awaited<ReturnType<typeof start>>;
let repo: string;

beforeEach(async () => {
  const made = temp.gitRepo("proof-api-", {
    "main.ts": "ok();\n",
    "package.json": '{"scripts":{"typecheck":"tsc","test":"bun test"}}',
  });
  repo = made.repo;
  writeFileSync(join(repo, "main.ts"), "better();\n");
  app = await start(repo, made.root);
});
afterEach(() => app.dispose());

it("clears a change only while its proof matches the code, and proves it again on request", async () => {
  const id = await app.review();
  const proof = await app.settled(id);
  expect(proof).toMatchObject({
    kind: "ready",
    freshness: { kind: "current" },
    bundle: { status: "passed", checks: [{ kind: "typecheck" }, { kind: "test" }] },
  });
  expect((await app.read(id)).review.verdict).toMatchObject({ outcome: "ready", checks: "passed" });
  expect(app.events.some((event) => event.kind === "reviewProof.updated")).toBe(true);

  writeFileSync(join(repo, "main.ts"), "changed();\n");
  expect(await app.proof(id)).toMatchObject({ freshness: { kind: "stale", reason: "worktree" } });
  expect((await app.read(id)).review.verdict?.outcome).toBe("unproven");

  app.checks.result = { status: "failed", exitCode: 2, durationMs: 5, excerpt: "main.ts(1,1)" };
  const before = app.checks.runs;
  await app.proof(id, "POST");
  expect(await app.settled(id)).toMatchObject({
    freshness: { kind: "current" },
    bundle: { status: "failed" },
  });
  expect(app.checks.runs).toBe(before + 2);
  expect((await app.read(id)).review.verdict).toMatchObject({
    outcome: "needs-work",
    checks: "failed",
  });
});

it("serves the diff in chapters and records who reviewed it", async () => {
  const detail = await app.read(await app.review());
  expect(detail.chapters?.map((chapter) => chapter.kind)).toEqual(["interface"]);
  expect(detail.review.seats).toMatchObject({ pinned: true, independence: "unknown-author" });
});

it(
  "persists browser proof when a preview URL is supplied",
  async () => {
    const id = await app.review();
    await app.settled(id);
    const preview = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("<p>Ready</p>", { headers: { "Content-Type": "text/html" } }),
    });
    try {
      const previewUrl = preview.url.href;
      await app.proof(id, "POST", { previewUrl });
      const proof = await app.settled(id);
      if (proof.kind !== "ready" || !proof.bundle.browserProof)
        throw new Error("Missing browser proof");
      expect(proof.bundle.browserProof).toMatchObject({
        url: previewUrl,
        consoleErrorCount: 0,
        failedRequestCount: 0,
      });
      expect(await Bun.file(proof.bundle.browserProof.screenshotPath).exists()).toBe(true);
    } finally {
      await preview.stop(true);
    }
  },
  CHROMIUM_TEST_TIMEOUT_MS,
);
