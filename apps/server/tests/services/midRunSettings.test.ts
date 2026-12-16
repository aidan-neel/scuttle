import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { awaitTurn, findTurn, runApp, SONNET_4_5, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const OPUS = { ...SONNET_4_5, model: "claude-opus-5-5" };
const APP_FILES = { "app.txt": "v0\n" };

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

describe("changing thread settings while a turn runs", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("keeps the running turn in place and starts the next turn in a new worktree on the new model with a fresh session", async () => {
    const { repo } = temp.gitRepo("scuttle-midrun-", APP_FILES);
    const firstRun = Promise.withResolvers<void>();
    const runs: RecordedRun[] = [];
    recordingAdapter(firstRun.promise, runs);
    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "midrun", "First");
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

        firstRun.resolve();
        yield* awaitTurn(events, { userMessage: "First" });
        expect(readThreadById(db, tid)?.cwd).toBe(repo);

        yield* threads.sendTurn(tid, { prompt: "Second" });
        yield* awaitTurn(events, { userMessage: "Second" });
        const after = readThreadById(db, tid)!;
        expect(after.worktreePath).toBeDefined();
        temp.track(after.worktreePath!);
        expect(after.cwd).toBe(after.worktreePath!);
        expect(NodeFS.existsSync(after.worktreePath!)).toBe(true);
        expect(after.sessionEpoch).toBe(1);
        expect(runs.map((r) => [r.cwd, r.model, r.runtimeMode, r.interactionMode])).toEqual([
          [repo, "claude-sonnet-4-5", "full-access", "default"],
          [after.worktreePath!, "claude-opus-5-5", "full-access", "plan"],
        ]);
        expect(runs[1]!.providerSessionId).toBeUndefined();
      }),
    );
  });

  it("applies a mid-run switch back to local before the queued turn drains", async () => {
    const { repo } = temp.gitRepo("scuttle-midrun-", APP_FILES);
    const firstRun = Promise.withResolvers<void>();
    const runs: RecordedRun[] = [];
    recordingAdapter(firstRun.promise, runs);
    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "midrun", "First", { runtime: "worktree" });
        const tid = created.thread.id;
        const worktreePath = created.thread.worktreePath!;
        temp.track(worktreePath);
        yield* Effect.promise(() => waitUntil(() => runs.length === 1));

        yield* threads.dispatchTurn(tid, { prompt: "Queued", mode: "queue" });
        const updated = yield* threads.update(tid, { runtime: "local" });
        expect(updated.cwd).toBe(worktreePath);
        expect(updated.branch).toBe("main");

        firstRun.resolve();
        yield* awaitTurn(events, { userMessage: "Queued" });
        expect(runs.map((r) => r.cwd)).toEqual([worktreePath, repo]);
        expect(readThreadById(db, tid)?.cwd).toBe(repo);
      }),
    );
  });

  it("keeps the live turn on its branch and checks out a mid-run branch switch before the next turn", async () => {
    const { repo } = temp.gitRepo("scuttle-midrun-", APP_FILES);
    Bun.spawnSync(["git", "branch", "feature-x"], { cwd: repo });
    const headOf = () =>
      Bun.spawnSync(["git", "symbolic-ref", "--short", "HEAD"], { cwd: repo })
        .stdout.toString()
        .trim();
    const firstRun = Promise.withResolvers<void>();
    const runs: RecordedRun[] = [];
    recordingAdapter(firstRun.promise, runs);
    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "midrun", "First");
        const tid = created.thread.id;
        yield* Effect.promise(() => waitUntil(() => runs.length === 1));

        const switched = yield* threads.update(tid, { branch: "feature-x" });
        expect(switched.branch).toBe("feature-x");
        expect(switched.status.kind).toBe("running");
        yield* threads.update(tid, { interactionMode: "plan" });
        expect(headOf()).toBe("main");

        firstRun.resolve();
        yield* awaitTurn(events, { userMessage: "First" });
        expect(headOf()).toBe("main");
        yield* threads.update(tid, { modelSelection: OPUS });

        yield* threads.sendTurn(tid, { prompt: "Second" });
        yield* awaitTurn(events, { userMessage: "Second" });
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
  });

  it("steers onto a newly chosen model without resuming the old session", async () => {
    const { repo } = temp.gitRepo("scuttle-midrun-", APP_FILES);
    const runs: RecordedRun[] = [];
    recordingAdapter(new Promise<void>(() => undefined), runs);
    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "midrun", "First");
        yield* Effect.promise(() => waitUntil(() => runs.length === 1));
        const steered = yield* threads.dispatchTurn(created.thread.id, {
          prompt: "Steer",
          mode: "steer",
          modelSelection: OPUS,
        });
        expect(steered.kind).toBe("steered");
        yield* awaitTurn(events, { userMessage: "Steer" });
        expect(findTurn(events, { userMessage: "First" }, "interrupted")).toBeDefined();
        expect(runs[1]?.model).toBe("claude-opus-5-5");
        expect(runs[1]?.providerSessionId).toBeUndefined();
        expect(runs[1]?.context).toContain("Partial insight from the first run");
      }),
    );
  });

  it("stops the old run before a steer starts in the newly requested worktree", async () => {
    const { repo } = temp.gitRepo("scuttle-midrun-", APP_FILES);
    const runs: RecordedRun[] = [];
    recordingAdapter(new Promise<void>(() => undefined), runs);
    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "midrun", "First");
        const tid = created.thread.id;
        yield* Effect.promise(() => waitUntil(() => runs.length === 1));
        yield* threads.update(tid, { runtime: "worktree" });

        const steered = yield* threads.dispatchTurn(tid, { prompt: "Steer", mode: "steer" });
        expect(steered.kind).toBe("started");
        expect(findTurn(events, { userMessage: "First" }, "interrupted")).toBeDefined();
        yield* awaitTurn(events, { userMessage: "Steer" });
        const after = readThreadById(db, tid)!;
        expect(after.worktreePath).toBeDefined();
        temp.track(after.worktreePath!);
        expect(runs.map((r) => r.cwd)).toEqual([repo, after.worktreePath!]);
      }),
    );
  });

  it("rejects a mid-run switch to worktree when the project has no Git commits", async () => {
    const root = temp.make("scuttle-midrun-plain-");
    const runs: RecordedRun[] = [];
    recordingAdapter(new Promise<void>(() => undefined), runs);
    await runApp(() =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(root, "plain", "First");
        yield* Effect.promise(() => waitUntil(() => runs.length === 1));
        const err = yield* threads
          .update(created.thread.id, { runtime: "worktree" })
          .pipe(Effect.flip);
        expect(err.message).toContain("Worktree runtime needs a Git repository");
        expect(readThreadById(db, created.thread.id)?.runtime).toBe("local");
        yield* threads.interrupt(created.thread.id);
      }),
    );
  });
});
