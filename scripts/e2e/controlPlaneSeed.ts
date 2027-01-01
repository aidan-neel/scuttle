import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  createProject,
  createThread,
  type Fixture,
  getThreadDetail,
  initGitRepo,
  threadOf,
  waitForIdle,
} from "./fixtures.ts";
import type { Harness } from "./harness.ts";
import { asRecord, getRecord, getString, type JsonRecord, records } from "./json.ts";

const MANIFEST = {
  name: "relay",
  packageManager: "bun@1.3.0",
  scripts: { typecheck: "echo types ok", lint: "bun lint.ts", test: "echo 12 pass" },
};

const RETRY_BEFORE = `export const retry = async (run: () => Promise<Response>, attempts = 3) => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await run();
    if (response.ok) return response;
  }
  throw new Error("Out of attempts");
};

export const isRetryable = (status: number) => status >= 500;

export const describeFailure = (status: number) => {
  if (status === 404) return "Not found";
  if (status >= 500) return "Server error";
  return "Request failed";
};

export const parseRetryAfter = (value: string | null) => {
  const seconds = Number(value);
  return Number.isFinite(seconds) ? seconds * 1_000 : null;
};

export const MAX_BODY_BYTES = 65_536;

export const attemptLabel = (attempt: number, attempts: number) => {
  if (attempt === 0) return "First try";
  if (attempt + 1 === attempts) return "Last try";
  return "Retry " + attempt;
};

export const isEmpty = (body: string) => body.trim().length === 0;

export const JITTER_MS = 40;
`;

const RETRY_AFTER = RETRY_BEFORE.replace(
  "    if (response.ok) return response;\n",
  "    if (response.ok) return response;\n    await Bun.sleep(250 * 2 ** attempt);\n",
).replace("JITTER_MS = 40", "JITTER_MS = 120");

const PASSING_TITLE = "Back off between delivery retries";
const FAILING_TITLE = "Rename the delivery states";
/** Worktrees with nothing to decide, whose cards show their branch and slot. */
export const RESTING_TITLES = ["Log each delivery", "Trim old deliveries"] as const;

const write = (root: string, files: Readonly<Record<string, string>>) => {
  for (const [path, content] of Object.entries(files)) {
    const file = NodePath.join(root, path);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, content);
  }
};

const seedProject = async (h: Harness): Promise<string> => {
  const root = initGitRepo(NodePath.join(h.tempRoot, "relay"));
  write(root, {
    "package.json": `${JSON.stringify(MANIFEST, null, 2)}\n`,
    "lint.ts":
      'import { existsSync } from "node:fs";\n\nprocess.exit(existsSync("lint-error") ? 1 : 0);\n',
    "src/retry.ts": RETRY_BEFORE,
    "src/contracts/delivery.ts": "export interface Delivery {\n  readonly id: string;\n}\n",
    "tests/retry.test.ts": 'import { retry } from "../src/retry.ts";\n\nvoid retry;\n',
  });
  const commit = ["-c", "user.name=Scuttle E2E", "-c", "user.email=e2e@scuttle.invalid"];
  for (const args of [
    ["add", "."],
    [...commit, "commit", "-q", "-m", "Add relay"],
  ]) {
    const result = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe" });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  }
  return createProject(h, root);
};

const worktreeThread = async (h: Harness, fx: Fixture, title: string) => {
  const id = await createThread(h, fx, title, { runtime: "worktree" });
  const path = getString(threadOf(await waitForIdle(h, id)), "worktreePath", "thread");
  return { id, path };
};

const settledReview = async (h: Harness, input: JsonRecord): Promise<string> => {
  const created = asRecord(await h.apiOk("POST", "/api/reviews", input), "review");
  const summary = "review" in created ? getRecord(created, "review", "review") : created;
  const id = getString(summary, "id", "review");
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    const detail = asRecord(await h.apiOk("GET", `/api/reviews/${id}`), "review detail");
    const review = getRecord(detail, "review", "review detail");
    if (review.status === "failed") throw new Error(`Review failed: ${String(review.error)}`);
    const proof = asRecord(await h.apiOk("GET", `/api/reviews/${id}/proof`), "proof");
    const running =
      proof.kind !== "ready" || getRecord(proof, "bundle", "proof").status === "running";
    if (review.status === "passed" && !running) return id;
    await Bun.sleep(250);
  }
  throw new Error(`Review ${id} did not finish`);
};

export interface ControlPlaneSeed {
  readonly projectId: string;
  readonly reviewId: string;
  readonly author: string;
  readonly failing: string;
  readonly asking: ReadonlyArray<string>;
}

/** Two worktree threads with real reviews and proofs, and two threads waiting on an approval. */
export const seedControlPlane = async (h: Harness, base: Fixture): Promise<ControlPlaneSeed> => {
  const projectId = await seedProject(h);
  const fx: Fixture = { ...base, projectId };
  const passing = await worktreeThread(h, fx, PASSING_TITLE);
  const failing = await worktreeThread(h, fx, FAILING_TITLE);

  write(passing.path, {
    "src/retry.ts": RETRY_AFTER,
    "src/contracts/delivery.ts":
      "export interface Delivery {\n  readonly id: string;\n  readonly attempts: number;\n}\n",
    "tests/retry.test.ts":
      'import { retry } from "../src/retry.ts";\n\nvoid retry;\nvoid "backs off";\n',
  });
  write(failing.path, { "lint-error": "", "src/retry.ts": RETRY_AFTER });

  for (const title of RESTING_TITLES) await worktreeThread(h, fx, title);

  const review = (threadId: string) =>
    settledReview(h, {
      projectId,
      threadId,
      target: { kind: "uncommitted", stagedOnly: false },
      mode: "flash",
      modelSelection: fx.model,
    });
  const [reviewId] = await Promise.all([review(passing.id), review(failing.id)]);

  const asking: string[] = [];
  for (const prompt of [
    "Run the relay tests [permission:bun test tests/retry.test.ts]",
    "Check the delivery queue [permission:curl https://queue.invalid/depth]",
  ]) {
    asking.push(await createThread(h, fx, prompt, { runtimeMode: "approval-required" }));
  }
  const deadline = Date.now() + 15_000;
  for (const id of asking) {
    while (Date.now() < deadline) {
      const turns = records((await getThreadDetail(h, id)).turns, "turns");
      if (turns.some((turn) => Array.isArray(turn.approvals) && turn.approvals.length > 0)) break;
      await Bun.sleep(200);
    }
  }

  return { projectId, reviewId, author: passing.id, failing: failing.id, asking };
};

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

const window = (kind: string, label: string, usedPercent: number, hours: number) => ({
  id: kind,
  kind,
  label,
  usedPercent,
  remainingPercent: 100 - usedPercent,
  resetsAt: inHours(hours),
  status: usedPercent >= 80 ? "warning" : "ok",
});

/** No isolated account reports plan limits, so the page answers for two. */
export const usageLimitsReport = () => ({
  generatedAt: new Date().toISOString(),
  providers: [
    ["claude", "claude", "Claude", 62, 34],
    ["codex", "codex", "Codex", 18, 86],
  ].map(([id, providerKind, providerName, session, weekly]) => ({
    providerId: id,
    providerKind,
    providerName,
    status: "ok",
    source: "probe",
    updatedAt: new Date().toISOString(),
    windows: [
      window("session", "5-hour", Number(session), 2),
      window("weekly", "Weekly", Number(weekly), 70),
    ],
  })),
});

const PLAN = [
  "## Move delivery retries into the queue",
  "1. Add `attempts` to `src/contracts/delivery.ts` and `src/contracts/queue.ts`",
  "2. Back off in `src/retry.ts` and `src/queue/worker.ts`",
  "3. Store failures in `src/queue/deadLetters.ts` and `src/persistence/failures.ts`",
  "4. Show them in `src/routes/failures.tsx` and `src/components/FailureList.tsx`",
  "5. Start 3 workers, one for each folder",
  "6. Cover it in `tests/queue.test.ts`",
].join("\n");

/** Only Claude asks to approve a plan, so the page turns the fake agent's request into one. */
export const planApprovalStub = `(() => {
  const real = window.fetch.bind(window);
  const plan = ${JSON.stringify(PLAN)};
  window.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const response = await real(input, init);
    if (!/\\/api\\/threads\\/[^/?]+(\\?|$)/.test(url)) return response;
    const body = await response.json();
    for (const turn of body.turns ?? []) {
      for (const approval of turn.approvals ?? []) {
        approval.title = "Approve plan";
        approval.description = plan;
        delete approval.command;
      }
    }
    return Response.json(body, { status: response.status });
  };
})()`;

export const usageLimitsStub = () => `(() => {
  const real = window.fetch.bind(window);
  const report = ${JSON.stringify(usageLimitsReport())};
  window.fetch = (input, init) =>
    String(input instanceof Request ? input.url : input).includes("/api/usage/limits")
      ? Promise.resolve(Response.json(report))
      : real(input, init);
})()`;
