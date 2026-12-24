import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { CompactThreadResult, type ThreadTurn } from "@scuttle/contracts";
import { ProviderId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { codexAdapter } from "../../src/providers/codexAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { buildCompactionSummary, MAX_SUMMARY_CHARS } from "../../src/services/compactionSummary.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import {
  apiRequest,
  awaitTurn,
  createProjectAgent,
  GPT_5_CODEX,
  runApp,
} from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

describe("thread compaction and session rollover", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("compacts an agent thread via HTTP, increments sessionEpoch, clears providerSessionId, and seeds handoff on next turn", async () => {
    const { repo } = temp.gitRepo("scuttle-compact-test-");

    const recordedPrompts: string[] = [];
    const recordedSessions: Array<string | undefined> = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        recordedPrompts.push(input.prompt);
        recordedSessions.push(input.providerSessionId);
        input.emit({ kind: "session", providerSessionId: "claude-sess-1" });
        return {
          finalText: "Implemented initial auth layer.",
          providerSessionId: "claude-sess-1",
          usage: { inputTokens: 1200, outputTokens: 300, contextWindowTokens: 200_000 },
        };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const threads = yield* ThreadService.ThreadService;

        const { agent } = yield* createProjectAgent(repo, "widgets");

        yield* agents.createMemory(agent.id, {
          category: "convention",
          title: "Auth invariant",
          content: "Always validate session cookies on server.",
          pinned: true,
        });
        yield* agents.createIssue(agent.id, {
          title: "Add refresh tokens",
          description: "Handle token rotation",
        });

        const turn0 = yield* agents.sendTurn(agent.id, { prompt: "Design auth layer" });
        expect(turn0.sessionEpoch).toBe(0);
        yield* awaitTurn(events, { id: turn0.id });
        yield* threads.update(agent.primaryThreadId, { modelSelection: GPT_5_CODEX });

        const compactRes = yield* apiRequest(
          "POST",
          `/api/threads/${agent.primaryThreadId}/compact`,
          { focus: "Keep auth decisions" },
        );
        expect(compactRes?.status).toBe(200);
        const compactPayload = Schema.decodeUnknownSync(CompactThreadResult)(
          yield* Effect.promise(() => compactRes!.json()),
        );

        expect(compactPayload.sessionEpoch).toBe(1);
        expect(compactPayload.thread.sessionEpoch).toBe(1);
        expect(compactPayload.thread.providerSessionId).toBeUndefined();
        expect(compactPayload.thread.lastUsage).toBeUndefined();
        expect(compactPayload.summary).toContain("Keep auth decisions");
        expect(compactPayload.summary).toContain("Design auth layer");
        expect(compactPayload.summary).toContain("Auth invariant");
        expect(compactPayload.summary).toContain("Add refresh tokens");

        expect(compactPayload.thread.modelSelection.model).toBe(GPT_5_CODEX.model);
        yield* threads.update(agent.primaryThreadId, { modelSelection: turn0.modelSelection });
        const turn1 = yield* threads.sendTurn(agent.primaryThreadId, {
          prompt: "Continue with refresh tokens",
        });
        expect(turn1.sessionEpoch).toBe(1);
        yield* awaitTurn(events, { id: turn1.id });

        expect(recordedPrompts[1]).toContain("<scuttle_memory_flush>");
        expect(recordedSessions[1]).toBe("claude-sess-1");
        expect(recordedPrompts[2]).toContain("<scuttle_agent_context>");
        expect(recordedPrompts[2]).toContain("<scuttle_session_handoff>");
        expect(recordedPrompts[2]).toContain("Keep auth decisions");
        expect(recordedPrompts[2]).toContain("Continue with refresh tokens");
        expect(recordedPrompts[2]).not.toContain("<scuttle_memory_flush>");
        expect(recordedSessions[2]).toBeUndefined();
        const visible = (yield* threads.getDetail(agent.primaryThreadId)).turns;
        expect(visible.map((t) => t.userMessage)).toEqual([
          "Design auth layer",
          "Continue with refresh tokens",
        ]);
      }),
    );
  });

  it("rolls over epoch and seeds handoff on model or provider switch for sessions with turns, and skips rollover before first turn", async () => {
    const { repo } = temp.gitRepo("scuttle-compact-test-");

    const codexPrompts: string[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        input.emit({ kind: "session", providerSessionId: "claude-sess-switch" });
        return { finalText: "Drafted plan in Claude.", providerSessionId: "claude-sess-switch" };
      },
    );
    spyOn(codexAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        codexPrompts.push(input.prompt);
        input.emit({ kind: "session", providerSessionId: "codex-sess-1" });
        return { finalText: "Executed in Codex.", providerSessionId: "codex-sess-1" };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const threads = yield* ThreadService.ThreadService;

        const proj = yield* projects.create({ path: repo, name: "switch-repo" });

        // Idle thread with 0 turns: switching model does NOT increment epoch.
        const idleThread = yield* threads.createIdle({
          projectId: proj.id,
          title: "Plain thread",
          runtime: "local",
          branch: "main",
          modelSelection: {
            providerId: ProviderId.make("claude"),
            providerKind: "claude",
            model: "claude-opus-5-5",
          },
        });
        const preTurnUpdated = yield* threads.update(idleThread.id, {
          modelSelection: {
            providerId: ProviderId.make("claude"),
            providerKind: "claude",
            model: "claude-sonnet-5-5",
          },
        });
        expect(preTurnUpdated.sessionEpoch ?? 0).toBe(0);
        expect(preTurnUpdated.activeSummary).toBeUndefined();

        // Run turn 0 on Claude.
        const t0 = yield* threads.sendTurn(idleThread.id, { prompt: "Plan database schema" });
        expect(t0.sessionEpoch).toBe(0);
        yield* awaitTurn(events, { id: t0.id });

        // Switch provider/model on sendTurn -> clean rollover to epoch 1 with handoff.
        const t1 = yield* threads.sendTurn(idleThread.id, {
          prompt: "Implement the schema",
          modelSelection: GPT_5_CODEX,
        });
        expect(t1.sessionEpoch).toBe(1);
        yield* awaitTurn(events, { id: t1.id });

        expect(codexPrompts[0]).toContain("<scuttle_session_handoff>");
        expect(codexPrompts[0]).toContain("Plan database schema");
        expect(codexPrompts[0]).toContain("Drafted plan in Claude.");
        expect(codexPrompts[0]).toContain("Implement the schema");

        const switchTo = (modelSelection: ThreadTurn["modelSelection"]) =>
          threads.update(idleThread.id, { modelSelection });
        yield* switchTo(preTurnUpdated.modelSelection);
        const restored = yield* switchTo(GPT_5_CODEX);
        expect(restored.sessionEpoch).toBe(1);
        expect(restored.providerSessionId).toBe("codex-sess-1");

        yield* switchTo(preTurnUpdated.modelSelection);
        const target = { ...GPT_5_CODEX, model: "gpt-6-codex" };
        yield* switchTo(target);
        const pending = yield* threads.getDetail(idleThread.id);
        expect(pending.thread.modelSelection.model).toBe(target.model);
        expect(pending.turns.at(-1)?.modelSelection.model).toBe(GPT_5_CODEX.model);
        expect(pending.thread.sessionEpoch).toBe(1);
        expect(pending.thread.providerSessionId).toBe("codex-sess-1");
        expect(pending.thread.activeSummary).toBe(restored.activeSummary);

        const t2 = yield* threads.sendTurn(idleThread.id, { prompt: "Verify the schema" });
        expect(t2.sessionEpoch).toBe(2);
        expect(t2.modelSelection.model).toBe(target.model);
        yield* awaitTurn(events, { id: t2.id });
        expect(codexPrompts[1]).toContain("<scuttle_session_handoff>");
        expect(codexPrompts[1]).toContain("Implement the schema");
      }),
    );
  });

  it("preserves existing handoff verbatim on double /compact and preserves newest turns plus pinned memories and open issues under large histories", async () => {
    const { repo } = temp.gitRepo("scuttle-compact-test-");

    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        input.emit({ kind: "session", providerSessionId: "claude-sess-double" });
        return {
          finalText: "Completed auth module and DB indices.",
          providerSessionId: "claude-sess-double",
        };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const agents = yield* AgentService.AgentService;
        const threads = yield* ThreadService.ThreadService;

        const { agent } = yield* createProjectAgent(repo, "budget-repo");

        yield* agents.createMemory(agent.id, {
          category: "convention",
          title: "Critical Pinned Invariant",
          content: "Never drop pinned memories during compaction.",
          pinned: true,
        });
        yield* agents.createIssue(agent.id, {
          title: "Survive large compaction summary",
          description: "Ensure open issues stay in handoff",
        });

        const turn0 = yield* agents.sendTurn(agent.id, { prompt: "Initial turn to compact" });
        yield* awaitTurn(events, { id: turn0.id });

        const firstCompact = yield* threads.compact(agent.primaryThreadId, {
          focus: "Auth and indices",
        });
        const secondCompactSame = yield* threads.compact(agent.primaryThreadId);
        expect(secondCompactSame.sessionEpoch).toBe(firstCompact.sessionEpoch + 1);
        expect(secondCompactSame.summary).toBe(firstCompact.summary);
        expect(secondCompactSame.summary).toContain("Initial turn to compact");
        expect(secondCompactSame.summary).toContain("Critical Pinned Invariant");

        const thirdCompactNewFocus = yield* threads.compact(agent.primaryThreadId, {
          focus: "Updated focus for next step",
        });
        expect(thirdCompactNewFocus.summary).toContain("Focus: Updated focus for next step");
        expect(thirdCompactNewFocus.summary).not.toContain("Focus: Auth and indices");
        expect(thirdCompactNewFocus.summary).toContain("Initial turn to compact");
        expect(thirdCompactNewFocus.summary).toContain("Survive large compaction summary");

        const currentThread = readThreadById(db, agent.primaryThreadId)!;
        const syntheticTurns: ThreadTurn[] = Array.from({ length: 15 }, (_, index) => ({
          id: TurnId.make(`turn-synth-${index}`),
          threadId: currentThread.id,
          sessionEpoch: currentThread.sessionEpoch ?? 0,
          userMessage: `TURN_USER_${index} ` + "x".repeat(220),
          assistantMessage: `TURN_ASST_${index} ` + "y".repeat(300),
          thinkingText: "",
          status: "completed",
          startedAt: "2026-11-25T00:00:00Z",
          completedAt: "2026-11-25T00:01:00Z",
          modelSelection: currentThread.modelSelection,
          activities: [],
          approvals: [],
        }));

        const largeSummary = buildCompactionSummary({
          db,
          thread: { ...currentThread, activeSummary: "PRIOR_HANDOFF " + "p".repeat(2_000) },
          turns: syntheticTurns,
        });
        expect(largeSummary.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
        expect(largeSummary).toContain("TURN_USER_14");
        expect(largeSummary).toContain("TURN_ASST_14");
        expect(largeSummary).toContain("Started from: TURN_USER_0");
        expect(largeSummary).not.toContain("TURN_ASST_0 ");
        expect(largeSummary).toContain("## Pinned Memories");
        expect(largeSummary).toContain("Critical Pinned Invariant");
        expect(largeSummary).toContain("## Open Issues");
        expect(largeSummary).toContain("Survive large compaction summary");
      }),
    );
  });
});
