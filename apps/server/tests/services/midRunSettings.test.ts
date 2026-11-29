import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";

const SONNET = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-5",
};
const OPUS = { ...SONNET, model: "claude-opus-5-5" };

const makeGitRepo = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-midrun-"));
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

const waitUntil = async (fn: () => boolean, ms = 6_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (fn()) return;
  throw new Error("Timed out waiting for condition.");
};

interface RecordedRun {
  readonly cwd: string;
  readonly context: string;
  readonly model: string;
  readonly runtimeMode: string;
  readonly interactionMode: string;
  readonly providerSessionId: string | undefined;
}

const recordingAdapter = (firstRunGate: Promise<void>, runs: RecordedRun[]) =>
  spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      runs.push({
        cwd: input.cwd,
        context: `${input.prompt}\n${input.freshSessionPrompt ?? ""}`,
        model: input.model,
        runtimeMode: input.runtimeMode,
        interactionMode: input.interactionMode,
        providerSessionId: input.providerSessionId,
      });
      input.emit({ kind: "session", providerSessionId: `sess-${runs.length}` });
      if (runs.length === 1) {
        input.emit({ kind: "assistant.delta", text: "Partial insight from the first run" });
        const aborted = new Promise<"aborted">((r) =>
          input.signal.addEventListener("abort", () => r("aborted")),
        );
        if ((await Promise.race([firstRunGate, aborted])) === "aborted") {
          return { interrupted: true };
        }
      }
      return { finalText: `done ${runs.length}` };
    },
  );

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

const turnDone = (events: ServerPushEvent[], name: string, status = "completed") =>
  events.some(
    (e) => e.kind === "turn.upserted" && e.turn.userMessage === name && e.turn.status === status,
  );

describe("changing thread settings while a turn runs", () => {
  const tempRoots: string[] = [];
  afterEach(() => {
    while (tempRoots.length > 0) NodeFS.rmSync(tempRoots.pop()!, { recursive: true, force: true });
  });

  it("keeps the running turn in place and starts the next turn in a new worktree on the new model with a fresh session", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    let release!: () => void;
    const runs: RecordedRun[] = [];
    const spy = recordingAdapter(new Promise<void>((r) => (release = r)), runs);
    try {
      await runTest((events) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "midrun" });
          const created = yield* threads.create({
            projectId: proj.id,
            prompt: "First",
            runtime: "local",
            branch: "main",
            modelSelection: SONNET,
          });
          const tid = created.thread.id;
          yield* Effect.promise(() => waitUntil(() => runs.length === 1));

          const updated = yield* threads.update(tid, {
            runtime: "worktree",
            modelSelection: OPUS,
            interactionMode: "plan",
            runtimeMode: "full-access",
          });
          expect(updated.runtime).toBe("worktree");
          expect(updated.modelSelection.model).toBe("claude-opus-5-5");
          expect(updated.cwd).toBe(repo);
          expect(updated.worktreePath).toBeUndefined();
          expect(updated.sessionEpoch ?? 0).toBe(0);
          expect(updated.status.kind).toBe("running");

          release();
          yield* Effect.promise(() => waitUntil(() => turnDone(events, "First")));
          expect(readThreadById(db, tid)?.cwd).toBe(repo);

          yield* threads.sendTurn(tid, { prompt: "Second" });
          yield* Effect.promise(() => waitUntil(() => turnDone(events, "Second")));
          const after = readThreadById(db, tid)!;
          expect(after.worktreePath).toBeDefined();
          tempRoots.push(after.worktreePath!);
          expect(after.cwd).toBe(after.worktreePath!);
          expect(NodeFS.existsSync(after.worktreePath!)).toBe(true);
          expect(after.sessionEpoch).toBe(1);
          expect(runs.map((r) => [r.cwd, r.model, r.runtimeMode, r.interactionMode])).toEqual([
            [repo, "claude-sonnet-4-5", "auto", "default"],
            [after.worktreePath!, "claude-opus-5-5", "full-access", "plan"],
          ]);
          expect(runs[1]!.providerSessionId).toBeUndefined();
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("applies a mid-run switch back to local before the queued turn drains", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    let release!: () => void;
    const runs: RecordedRun[] = [];
    const spy = recordingAdapter(new Promise<void>((r) => (release = r)), runs);
    try {
      await runTest((events) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "midrun" });
          const created = yield* threads.create({
            projectId: proj.id,
            prompt: "First",
            runtime: "worktree",
            branch: "main",
            modelSelection: SONNET,
          });
          const tid = created.thread.id;
          const worktreePath = created.thread.worktreePath!;
          tempRoots.push(worktreePath);
          yield* Effect.promise(() => waitUntil(() => runs.length === 1));

          yield* threads.dispatchTurn(tid, { prompt: "Queued", mode: "queue" });
          const updated = yield* threads.update(tid, { runtime: "local" });
          expect(updated.cwd).toBe(worktreePath);
          expect(updated.branch).toBe("main");

          release();
          yield* Effect.promise(() => waitUntil(() => turnDone(events, "Queued")));
          expect(runs.map((r) => r.cwd)).toEqual([worktreePath, repo]);
          expect(readThreadById(db, tid)?.cwd).toBe(repo);
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the live turn on its branch and checks out a mid-run branch switch before the next turn", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    Bun.spawnSync(["git", "branch", "feature-x"], { cwd: repo });
    const headOf = () =>
      Bun.spawnSync(["git", "symbolic-ref", "--short", "HEAD"], { cwd: repo })
        .stdout.toString()
        .trim();
    let release!: () => void;
    const runs: RecordedRun[] = [];
    const spy = recordingAdapter(new Promise<void>((r) => (release = r)), runs);
    try {
      await runTest((events) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "midrun" });
          const created = yield* threads.create({
            projectId: proj.id,
            prompt: "First",
            runtime: "local",
            branch: "main",
            modelSelection: SONNET,
          });
          const tid = created.thread.id;
          yield* Effect.promise(() => waitUntil(() => runs.length === 1));

          const switched = yield* threads.update(tid, { branch: "feature-x" });
          expect(switched.branch).toBe("feature-x");
          expect(switched.status.kind).toBe("running");
          yield* threads.update(tid, { interactionMode: "plan" });
          expect(headOf()).toBe("main");

          release();
          yield* Effect.promise(() => waitUntil(() => turnDone(events, "First")));
          expect(headOf()).toBe("main");
          yield* threads.update(tid, { modelSelection: OPUS });

          yield* threads.sendTurn(tid, { prompt: "Second" });
          yield* Effect.promise(() => waitUntil(() => turnDone(events, "Second")));
          expect(headOf()).toBe("feature-x");
          const after = readThreadById(db, tid)!;
          expect(after.branch).toBe("feature-x");
          expect(after.cwd).toBe(repo);
          expect(runs.map((r) => [r.cwd, r.interactionMode])).toEqual([
            [repo, "default"],
            [repo, "plan"],
          ]);
          expect(runs[1]!.model).toBe("claude-opus-5-5");
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("steers onto a newly chosen model without resuming the old session", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    const runs: RecordedRun[] = [];
    const spy = recordingAdapter(new Promise<void>(() => undefined), runs);
    try {
      await runTest((events) =>
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "midrun" });
          const created = yield* threads.create({
            projectId: proj.id,
            prompt: "First",
            runtime: "local",
            branch: "main",
            modelSelection: SONNET,
          });
          yield* Effect.promise(() => waitUntil(() => runs.length === 1));
          const steered = yield* threads.dispatchTurn(created.thread.id, {
            prompt: "Steer",
            mode: "steer",
            modelSelection: OPUS,
          });
          expect(steered.kind).toBe("steered");
          yield* Effect.promise(() => waitUntil(() => turnDone(events, "Steer")));
          expect(turnDone(events, "First", "interrupted")).toBe(true);
          expect(runs[1]?.model).toBe("claude-opus-5-5");
          expect(runs[1]?.providerSessionId).toBeUndefined();
          expect(runs[1]?.context).toContain("Partial insight from the first run");
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("stops the old run before a steer starts in the newly requested worktree", async () => {
    const { root, repo } = makeGitRepo();
    tempRoots.push(root);
    const runs: RecordedRun[] = [];
    const spy = recordingAdapter(new Promise<void>(() => undefined), runs);
    try {
      await runTest((events) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "midrun" });
          const created = yield* threads.create({
            projectId: proj.id,
            prompt: "First",
            runtime: "local",
            branch: "main",
            modelSelection: SONNET,
          });
          const tid = created.thread.id;
          yield* Effect.promise(() => waitUntil(() => runs.length === 1));
          yield* threads.update(tid, { runtime: "worktree" });

          const steered = yield* threads.dispatchTurn(tid, { prompt: "Steer", mode: "steer" });
          expect(steered.kind).toBe("started");
          expect(turnDone(events, "First", "interrupted")).toBe(true);
          yield* Effect.promise(() => waitUntil(() => turnDone(events, "Steer")));
          const after = readThreadById(db, tid)!;
          expect(after.worktreePath).toBeDefined();
          tempRoots.push(after.worktreePath!);
          expect(runs.map((r) => r.cwd)).toEqual([repo, after.worktreePath!]);
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("rejects a mid-run switch to worktree when the project has no Git commits", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-midrun-plain-"));
    tempRoots.push(root);
    const runs: RecordedRun[] = [];
    const spy = recordingAdapter(new Promise<void>(() => undefined), runs);
    try {
      await runTest(() =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: root, name: "plain" });
          const created = yield* threads.create({
            projectId: proj.id,
            prompt: "First",
            runtime: "local",
            branch: "main",
            modelSelection: SONNET,
          });
          yield* Effect.promise(() => waitUntil(() => runs.length === 1));
          const err = yield* threads
            .update(created.thread.id, { runtime: "worktree" })
            .pipe(Effect.flip);
          expect(err.message).toContain("Worktree runtime needs a Git repository");
          expect(readThreadById(db, created.thread.id)?.runtime).toBe("local");
          yield* threads.interrupt(created.thread.id);
        }),
      );
    } finally {
      spy.mockRestore();
    }
  });
});
