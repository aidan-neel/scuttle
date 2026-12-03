import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import * as ThreadWorktreeService from "../../src/services/ThreadWorktreeService.ts";
import { readThreadActiveRuntime, readThreadById } from "../../src/services/threadStore.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-5",
};

const waitUntil = async (fn: () => boolean, ms = 4_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (fn()) return;
  throw new Error("Timed out waiting for condition.");
};

interface Run {
  readonly cwd: string;
  readonly providerSessionId: string | undefined;
}

describe("worktree handoff during a live run", () => {
  let root = "";
  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-wtm-")));
  });
  afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

  it("keeps the running turn in place, moves the next turn into the worktree with a fresh session, and ignores a repeated path", async () => {
    const repo = makeTempGitRepo(root, "midrun");
    const runs: Run[] = [];
    const gates = new Map<number, () => void>();
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        runs.push({ cwd: input.cwd, providerSessionId: input.providerSessionId });
        const n = runs.length;
        input.emit({ kind: "session", providerSessionId: `sess-${n}` });
        if (n <= 2) {
          const released = new Promise<"released">((r) => gates.set(n, () => r("released")));
          const aborted = new Promise<"aborted">((r) =>
            input.signal.addEventListener("abort", () => r("aborted")),
          );
          if ((await Promise.race([released, aborted])) === "aborted") return { interrupted: true };
        }
        return { finalText: `done ${n}` };
      },
    );
    const runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    const events: ServerPushEvent[] = [];
    const turnDone = (prompt: string) =>
      events.some(
        (e) =>
          e.kind === "turn.upserted" &&
          e.turn.userMessage === prompt &&
          e.turn.status === "completed",
      );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const unsub = (yield* EventBus.EventBus).subscribe((e) => events.push(e));
          const { db } = yield* Sqlite.SqliteDatabase;
          const threads = yield* ThreadService.ThreadService;
          const handoffs = yield* ThreadWorktreeService.ThreadWorktreeService;
          const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
            p.create({ path: repo }),
          );
          const created = yield* threads.create({
            projectId: project.id,
            prompt: "First",
            runtime: "local",
            branch: "main",
            modelSelection: MODEL,
          });
          const tid = created.thread.id;
          yield* Effect.promise(() => waitUntil(() => gates.has(1)));
          NodeFS.writeFileSync(NodePath.join(repo, "agent-edit.txt"), "from the running turn\n");

          const result = yield* handoffs.handoff(tid, { branch: "mid/handoff" });
          const path = result.worktreePath;
          expect(result.thread.runtime).toBe("worktree");
          expect(result.thread.worktreePath).toBe(path);
          expect(result.thread.cwd).toBe(repo);
          expect(result.thread.status.kind).toBe("running");
          expect(readThreadActiveRuntime(db, tid)).toBe("local");
          expect(NodeFS.existsSync(NodePath.join(path, "agent-edit.txt"))).toBe(true);
          expect(NodeFS.existsSync(NodePath.join(repo, "agent-edit.txt"))).toBe(false);

          gates.get(1)!();
          yield* Effect.promise(() => waitUntil(() => turnDone("First")));
          expect(readThreadById(db, tid)?.providerSessionId).toBe("sess-1");

          yield* threads.sendTurn(tid, { prompt: "Second" });
          yield* Effect.promise(() => waitUntil(() => gates.has(2)));
          const moved = readThreadById(db, tid)!;
          expect(moved.cwd).toBe(path);
          expect(moved.branch).toBe("mid/handoff");

          const repeated = yield* threads.update(tid, { runtime: "worktree", worktreePath: path });
          expect(repeated.cwd).toBe(path);
          expect(readThreadActiveRuntime(db, tid)).toBeNull();

          gates.get(2)!();
          yield* Effect.promise(() => waitUntil(() => turnDone("Second")));
          yield* threads.sendTurn(tid, { prompt: "Third" });
          yield* Effect.promise(() => waitUntil(() => turnDone("Third")));
          expect(runs).toEqual([
            { cwd: repo, providerSessionId: undefined },
            { cwd: path, providerSessionId: undefined },
            { cwd: path, providerSessionId: "sess-2" },
          ]);
          unsub();
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });
});
