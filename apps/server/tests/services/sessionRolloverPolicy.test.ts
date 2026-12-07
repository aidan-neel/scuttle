import { describe, expect, it } from "bun:test";
import type { Thread, ThreadTurn, TurnUsage } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import {
  compactBudgetTokens,
  decideAutoRollover,
} from "../../src/services/sessionRolloverPolicy.ts";

const usage = (inputTokens: number): TurnUsage => ({
  inputTokens,
  outputTokens: 1_000,
  contextWindowTokens: 200_000,
});

const thread = (overrides: Partial<Thread> = {}): Thread => ({
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  projectName: "repo",
  title: "Bot",
  runtime: "local",
  branch: "main",
  cwd: "/repo",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-4-5",
  },
  runtimeMode: "full-access",
  interactionMode: "default",
  status: { kind: "idle" },
  sessionEpoch: 2,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  ...overrides,
});

const turn = (index: number, overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make(`turn-${index}`),
  threadId: ThreadId.make("thread-1"),
  sessionEpoch: 2,
  userMessage: `message ${index}`,
  assistantMessage: "ok",
  thinkingText: "",
  status: "completed",
  startedAt: "2026-12-01T00:00:00Z",
  modelSelection: thread().modelSelection,
  activities: [],
  approvals: [],
  ...overrides,
});

describe("decideAutoRollover", () => {
  const twoTurns = [turn(1, { usage: usage(30_000) }), turn(2)];

  it("resets once the latest call fills 80% of the window and the epoch has two real turns", () => {
    expect(decideAutoRollover(thread({ lastUsage: usage(160_000) }), twoTurns)).toEqual({
      kind: "rollover",
      usedTokens: 161_000,
      budgetTokens: 160_000,
    });
  });

  it("skips under the budget and without usage", () => {
    expect(decideAutoRollover(thread({ lastUsage: usage(100_000) }), twoTurns)).toMatchObject({
      reason: "under-budget",
    });
    expect(decideAutoRollover(thread(), twoTurns)).toMatchObject({ reason: "no-usage" });
  });

  it("honors the thread's compact-at budget and treats a full-window budget as opted out", () => {
    expect(
      decideAutoRollover(thread({ lastUsage: usage(100_000), compactAtTokens: 90_000 }), twoTurns),
    ).toMatchObject({ kind: "rollover", budgetTokens: 90_000 });
    expect(
      decideAutoRollover(thread({ lastUsage: usage(199_000), compactAtTokens: 200_000 }), twoTurns),
    ).toMatchObject({ reason: "disabled" });
    expect(compactBudgetTokens(thread({ compactAtTokens: 250_000 }), twoTurns)).toBeNull();
  });

  it("does not reset a fresh epoch again before it has two completed turns", () => {
    const fresh = [turn(1), turn(0, { sessionEpoch: 1 }), turn(2, { status: "failed" })];
    expect(decideAutoRollover(thread({ lastUsage: usage(170_000) }), fresh)).toMatchObject({
      reason: "too-few-turns",
    });
    const hidden = [turn(1), turn(2, { origin: "bounce" })];
    expect(decideAutoRollover(thread({ lastUsage: usage(170_000) }), hidden)).toMatchObject({
      reason: "too-few-turns",
    });
  });

  it("budgets a 1M-window model at the 400K default when its usage omits the window", () => {
    const opus = thread({
      modelSelection: { ...thread().modelSelection, model: "claude-opus-5-5" },
      lastUsage: { inputTokens: 170_000, outputTokens: 1_000 },
    });
    expect(compactBudgetTokens(opus, [])).toBe(400_000);
    expect(decideAutoRollover(opus, twoTurns)).toMatchObject({ reason: "under-budget" });
  });

  it("keeps a custom compact-at budget above the 400K default on a 1M window", () => {
    const opus = thread({
      modelSelection: { ...thread().modelSelection, model: "claude-opus-5-5" },
      lastUsage: { inputTokens: 500_000, outputTokens: 1_000 },
      compactAtTokens: 700_000,
    });
    expect(compactBudgetTokens(opus, [])).toBe(700_000);
    expect(decideAutoRollover(opus, twoTurns)).toMatchObject({ reason: "under-budget" });
  });

  it("keeps the window a model last reported after a reset cleared the session's usage", () => {
    const reported = [turn(1, { usage: { ...usage(30_000), contextWindowTokens: 500_000 } })];
    expect(compactBudgetTokens(thread(), reported)).toBe(400_000);
  });

  it("does not loop when the epoch already started near the budget", () => {
    const heavy = [turn(1, { usage: usage(150_000) }), turn(2)];
    expect(decideAutoRollover(thread({ lastUsage: usage(170_000) }), heavy)).toMatchObject({
      reason: "baseline-over-budget",
    });
  });
});
