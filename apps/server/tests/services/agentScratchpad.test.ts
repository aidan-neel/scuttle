import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { SCRATCHPAD_MAX_CHARS, type ServerPushEvent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { dispatchScratchpadMcpTool } from "../../src/mcp/scratchpadMcpTools.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { nextScratchpadContent } from "../../src/services/agent/agentScratchpadStore.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";

const makeRepo = (): { root: string; repo: string } => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-pad-test-"));
  const repo = NodePath.join(root, "repo");
  NodeFS.mkdirSync(repo, { recursive: true });
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: repo });
  Bun.spawnSync(["git", "config", "user.email", "test@example.com"], { cwd: repo });
  Bun.spawnSync(["git", "config", "user.name", "Test"], { cwd: repo });
  NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "# repo\n");
  Bun.spawnSync(["git", "add", "."], { cwd: repo });
  Bun.spawnSync(["git", "commit", "-qm", "init"], { cwd: repo });
  return { root, repo };
};

const waitUntil = async (fn: () => boolean, timeoutMs = 2_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for condition.");
};

describe("nextScratchpadContent", () => {
  it("replaces by default and appends a line in append mode", () => {
    expect(nextScratchpadContent("old", { content: " new " })).toBe("new");
    expect(nextScratchpadContent("line 1", { content: "line 2", mode: "append" })).toBe(
      "line 1\nline 2",
    );
    expect(nextScratchpadContent("", { content: "first", mode: "append" })).toBe("first");
  });

  it("drops the oldest whole lines when an append overflows the cap", () => {
    const line = "x".repeat(99);
    const full = Array.from({ length: SCRATCHPAD_MAX_CHARS / 100 }, () => line).join("\n");
    const next = nextScratchpadContent(`first line\n${full}`, {
      content: "newest",
      mode: "append",
    });
    expect(next.length).toBeLessThanOrEqual(SCRATCHPAD_MAX_CHARS);
    expect(next.endsWith("\nnewest")).toBe(true);
    expect(next).not.toContain("first line");
    expect(next.startsWith("x")).toBe(true);
  });
});

describe("Bot scratchpad context", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const dir of roots.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("shows the pad to each fresh session, skips it while unchanged, and skips the Bot's own edits", async () => {
    const { root, repo } = makeRepo();
    roots.push(root);
    const prompts: string[] = [];
    const runSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        prompts.push(input.prompt);
        input.emit({ kind: "session", providerSessionId: "pad-sess" });
        return { finalText: "ok", providerSessionId: "pad-sess" };
      },
    );
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const events: ServerPushEvent[] = [];
          (yield* EventBus.EventBus).subscribe((e) => events.push(e));
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const project = yield* projects.create({ path: repo, name: "repo" });
          const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
          const send = (prompt: string) =>
            Effect.gen(function* () {
              yield* agents.sendTurn(agent.id, { prompt });
              yield* Effect.promise(() =>
                waitUntil(() =>
                  events.some(
                    (e) =>
                      e.kind === "turn.upserted" &&
                      e.turn.userMessage === prompt &&
                      e.turn.status === "completed",
                  ),
                ),
              );
              return prompts[prompts.length - 1]!;
            });

          yield* agents.writeScratchpad(agent.id, { content: "Goal: ship the parser" });
          const first = yield* send("Turn one");
          expect(first).toContain("<scuttle_scratchpad>");
          expect(first).toContain("Goal: ship the parser");

          expect(yield* send("Turn two")).not.toContain("<scuttle_scratchpad>");

          yield* agents.writeScratchpad(
            agent.id,
            { content: "Next: wire the lexer", mode: "append" },
            agent.primaryThreadId,
          );
          expect(yield* send("Turn three")).not.toContain("<scuttle_scratchpad>");

          yield* agents.writeScratchpad(agent.id, { content: "User says: pause the parser" });
          const fourth = yield* send("Turn four");
          expect(fourth).toContain("User says: pause the parser");
          expect((yield* agents.readScratchpad(agent.id)).content).toBe(
            "User says: pause the parser",
          );

          const viaMcp = yield* Effect.promise(() =>
            dispatchScratchpadMcpTool(
              "scuttle_scratchpad_write",
              { content: "From the Bot", mode: "append" },
              { agentId: agent.id, threadId: agent.primaryThreadId },
              agents,
            ),
          );
          expect(viaMcp).toMatchObject({ content: "User says: pause the parser\nFrom the Bot" });
          expect(yield* send("Turn five")).not.toContain("<scuttle_scratchpad>");
        }),
      );
    } finally {
      runSpy.mockRestore();
      await runtime.dispose();
    }
  });
});
