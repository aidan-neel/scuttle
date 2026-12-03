import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ThreadTurn } from "@scuttle/contracts";
import { AgentDelegationId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { summarizeTurnOutput } from "../../src/services/agent/agentBounceDispatcher.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";

const waitUntil = async (fn: () => boolean, ms = 4_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (fn()) return;
  throw new Error("Timed out waiting for condition.");
};

const turnWith = (assistantMessage: string): ThreadTurn =>
  ({ assistantMessage, status: "completed" }) as unknown as ThreadTurn;

describe("delegation follow-ups", () => {
  const roots: string[] = [];
  afterEach(() => {
    while (roots.length > 0) NodeFS.rmSync(roots.pop()!, { recursive: true, force: true });
  });

  it("keeps the end of a long worker report instead of its opening narration", () => {
    const narration = Array.from({ length: 80 }, (_, i) => `Step ${i}: looking at files.`);
    const summary = summarizeTurnOutput(
      turnWith([...narration, "## Final report", "All checks passed."].join("\n\n")),
      "completed",
    );
    expect(summary.startsWith("...")).toBe(true);
    expect(summary.endsWith("All checks passed.")).toBe(true);
    expect(summary).not.toContain("Step 0:");
    expect(summary.length).toBeLessThanOrEqual(1_503);
    expect(summarizeTurnOutput(turnWith("Short."), "completed")).toBe("Short.");
  });

  it("summarizes from the provider's final message when one was stored", () => {
    const turn = turnWith("Now the probe script in the scratchpad.\n\nAll checks passed.");
    expect(summarizeTurnOutput(turn, "completed", "All checks passed.")).toBe("All checks passed.");
  });

  it("reopens a settled delegation for a follow-up and re-settles it with the new result", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-followup-"));
    roots.push(root);
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
    let calls = 0;
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => {
      calls += 1;
      return { finalText: `Pass ${calls} done.` };
    });
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: root, name: "scuttle" });
          const agent = (yield* agents.list()).find((a) => a.projectId === proj.id)!;
          const d = yield* agents.delegateTask(agent.id, {
            role: "medium",
            kind: "task",
            title: "Worker",
            brief: "Do it",
            runtime: "local",
          });
          const settledWith = (summary: string) => () => {
            const row = readDelegationByDelegationId(db, d.id);
            return row?.status === "completed" && row.resultSummary === summary;
          };
          yield* Effect.promise(() => waitUntil(settledWith("Pass 1 done.")));

          const { delegation: reopened } = yield* agents.messageDelegation(
            d.id,
            "Also handle env.",
          );
          expect(reopened.status).toBe("running");
          expect(reopened.resultSummary).toBeUndefined();
          yield* Effect.promise(() => waitUntil(settledWith("Pass 2 done.")));
          expect(readDelegationByDelegationId(db, d.id)?.parentNotifiedAt).toBeUndefined();

          yield* threads.sendTurn(d.childThreadId, { prompt: "One more pass." });
          yield* Effect.promise(() => waitUntil(settledWith("Pass 3 done.")));
          const sent = (yield* threads.getDetail(d.childThreadId)).turns;
          expect(sent.map((turn) => turn.origin ?? "user")).toEqual(["user", "agent", "user"]);

          const missing = yield* agents
            .messageDelegation(AgentDelegationId.make("nope"), "hi")
            .pipe(Effect.flip);
          expect(missing.reason).toBe("not-found");
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });

  it("rejects a follow-up to a canceled delegation", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-followup-"));
    roots.push(root);
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ finalText: "late" }), 5_000)),
    );
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const proj = yield* projects.create({ path: root, name: "scuttle" });
          const agent = (yield* agents.list()).find((a) => a.projectId === proj.id)!;
          const d = yield* agents.delegateTask(agent.id, {
            role: "medium",
            kind: "task",
            title: "Worker",
            brief: "Do it",
            runtime: "local",
          });
          const busy = yield* agents.messageDelegation(d.id, "too early").pipe(Effect.flip);
          expect(busy.detail).toContain("still running");
          yield* agents.cancelDelegationById(d.id);
          const canceled = yield* agents.messageDelegation(d.id, "again").pipe(Effect.flip);
          expect(canceled.detail).toContain("was canceled");
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });
});
