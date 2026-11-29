import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type {
  ApprovalDecision,
  HarnessTurnInput,
  HarnessTurnResult,
} from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";

const CLAUDE = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-5",
};

const makeGitRepo = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-steer-"));
  const repo = NodePath.join(root, "repo");
  NodeFS.mkdirSync(repo, { recursive: true });
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: repo });
  Bun.spawnSync(["git", "config", "user.email", "t@e.co"], { cwd: repo });
  Bun.spawnSync(["git", "config", "user.name", "T"], { cwd: repo });
  NodeFS.writeFileSync(NodePath.join(repo, "app.txt"), "v0\n");
  Bun.spawnSync(["git", "add", "."], { cwd: repo });
  Bun.spawnSync(["git", "commit", "-qm", "init"], { cwd: repo });
  return { root, repo };
};

const waitUntil = async (fn: () => boolean, ms = 4_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(5)) if (fn()) return;
  throw new Error("Timed out waiting for condition.");
};

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const untilAborted = (signal: AbortSignal) =>
  new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }));

const settledTurn = (events: ServerPushEvent[], msg: string, status: string) =>
  events.find(
    (e): e is Extract<ServerPushEvent, { kind: "turn.upserted" }> =>
      e.kind === "turn.upserted" && e.turn.userMessage === msg && e.turn.status === status,
  )?.turn;

const runTest = async <E>(
  fn: (
    events: ServerPushEvent[],
  ) => Effect.Effect<void, E, Layer.Success<ReturnType<typeof makeAppLayer>>>,
) => {
  const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
  const events: ServerPushEvent[] = [];
  try {
    await runtime.runPromise(
      Effect.gen(function* () {
        const unsub = (yield* EventBus.EventBus).subscribe((e) => events.push(e));
        try {
          yield* fn(events);
        } finally {
          unsub();
        }
      }),
    );
  } finally {
    await runtime.dispose();
  }
};

describe("mid-run steering and assistant paragraph spacing", () => {
  const tempRoots: string[] = [];
  afterEach(() => {
    while (tempRoots.length > 0) NodeFS.rmSync(tempRoots.pop()!, { recursive: true, force: true });
  });

  it("starts a new visible turn for a steering message, keeps the thread running, and resumes the flushed session", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    const originalStarted = deferred();
    const steerStarted = deferred();
    const steerGate = deferred();
    let steerSessionId: string | undefined;

    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (input.prompt.includes("Original ask")) {
          input.emit({ kind: "session", providerSessionId: "s-1" });
          input.emit({ kind: "assistant.delta", text: "Partial answer" });
          originalStarted.resolve();
          await untilAborted(input.signal);
          await Bun.sleep(30);
          input.emit({ kind: "session", providerSessionId: "s-flushed" });
          return { interrupted: true, providerSessionId: "s-flushed" };
        }
        if (input.prompt.includes("Steer now")) {
          steerSessionId = input.providerSessionId;
          steerStarted.resolve();
          await steerGate.promise;
          return { finalText: "Steered done" };
        }
        return { finalText: "Drained" };
      },
    );

    try {
      await runTest((events) =>
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "steer" });
          const created = yield* threads.create({
            projectId: proj.id,
            prompt: "Original ask",
            runtime: "local",
            branch: "main",
            modelSelection: CLAUDE,
          });
          const tid = created.thread.id;
          const originalId = created.turns[0]!.id;
          yield* Effect.promise(() => originalStarted.promise);

          const queued = yield* threads.dispatchTurn(tid, {
            prompt: "Queued later",
            mode: "queue",
          });
          expect(queued.kind).toBe("queued");

          const url = `http://127.0.0.1/api/threads/${tid}/turns`;
          const res = yield* handleApiRequest(
            new Request(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ prompt: "Steer now", mode: "steer" }),
            }),
            new URL(url),
          );
          expect(res?.status).toBe(201);
          const body = (yield* Effect.promise(() => res!.json())) as {
            kind: string;
            id: string;
            userMessage: string;
          };
          expect(body.kind).toBe("steered");
          expect(body.id).not.toBe(originalId);
          expect(body.userMessage).toBe("Steer now");
          expect(settledTurn(events, "Steer now", "running")).toBeDefined();

          yield* Effect.promise(() => steerStarted.promise);
          const interrupted = settledTurn(events, "Original ask", "interrupted");
          expect(interrupted?.assistantMessage).toBe("Partial answer");
          expect(steerSessionId).toBe("s-flushed");

          const detail = yield* threads.getDetail(tid);
          expect(detail.thread.status.kind).toBe("running");
          expect(detail.turns.map((t) => [t.userMessage, t.status])).toEqual([
            ["Original ask", "interrupted"],
            ["Steer now", "running"],
          ]);
          expect((yield* threads.listQueuedTurns(tid)).map((q) => q.prompt)).toEqual([
            "Queued later",
          ]);

          steerGate.resolve();
          yield* Effect.promise(() =>
            waitUntil(() => settledTurn(events, "Queued later", "completed") !== undefined),
          );
          expect(settledTurn(events, "Steer now", "completed")?.assistantMessage).toBe(
            "Steered done",
          );
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("dismisses a pending approval on the superseded run and keeps the thread running for the steer", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    const approvalRequested = deferred();
    const steerStarted = deferred();
    const decisions: ApprovalDecision[] = [];

    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (input.prompt.includes("Needs approval")) {
          input.emit({
            kind: "approval.requested",
            requestId: "req-1",
            approvalKind: "permission",
            title: "Run rm -rf build",
            options: [{ id: "allow", label: "Allow" }],
            resolve: (decision) => decisions.push(decision),
          });
          approvalRequested.resolve();
          await untilAborted(input.signal);
          return { interrupted: true };
        }
        steerStarted.resolve();
        return { finalText: "Steered" };
      },
    );

    try {
      await runTest((events) =>
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "approval" });
          const created = yield* threads.create({
            projectId: proj.id,
            prompt: "Needs approval",
            runtime: "local",
            branch: "main",
            modelSelection: CLAUDE,
          });
          yield* Effect.promise(() => approvalRequested.promise);
          expect((yield* threads.getDetail(created.thread.id)).thread.status.kind).toBe(
            "needs-input",
          );

          const steered = yield* threads.dispatchTurn(created.thread.id, {
            prompt: "Skip that, just lint",
            mode: "steer",
          });
          expect(steered.kind).toBe("steered");
          expect(decisions).toEqual([{ optionId: "decline", dismissed: true }]);
          expect((yield* threads.getDetail(created.thread.id)).thread.status.kind).toBe("running");

          yield* Effect.promise(() => steerStarted.promise);
          yield* Effect.promise(() =>
            waitUntil(() => settledTurn(events, "Skip that, just lint", "completed") !== undefined),
          );
          expect(settledTurn(events, "Needs approval", "interrupted")).toBeDefined();
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("inserts paragraph breaks between assistant text separated by tool activity, matching the streamed deltas", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        const tool = (key: string) => {
          input.emit({
            kind: "activity.started",
            key,
            activityKind: "command",
            label: "Ran git status",
            activeLabel: "Running git status",
          });
          input.emit({ kind: "activity.updated", key, status: "completed" });
        };
        input.emit({ kind: "assistant.delta", text: "scope the history feature." });
        tool("t1");
        input.emit({ kind: "assistant.delta", text: "The Scuttle watcher" });
        input.emit({ kind: "assistant.delta", text: " saw a dirty tree.\n" });
        tool("t2");
        input.emit({ kind: "assistant.delta", text: "I opened PR #17." });
        tool("t3");
        input.emit({ kind: "assistant.delta", text: "\n\nAlready spaced." });
        return { finalText: "ignored" };
      },
    );

    try {
      await runTest((events) =>
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "spacing" });
          yield* threads.create({
            projectId: proj.id,
            prompt: "Spacing",
            runtime: "local",
            branch: "main",
            modelSelection: CLAUDE,
          });
          yield* Effect.promise(() =>
            waitUntil(() => settledTurn(events, "Spacing", "completed") !== undefined),
          );
          const expected =
            "scope the history feature.\n\nThe Scuttle watcher saw a dirty tree.\n\nI opened PR #17.\n\nAlready spaced.";
          expect(settledTurn(events, "Spacing", "completed")?.assistantMessage).toBe(expected);
          const streamed = events
            .flatMap((e) => (e.kind === "turn.delta" && e.channel === "assistant" ? [e.delta] : []))
            .join("");
          expect(streamed).toBe(expected);
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });
});
