import { describe, expect, it } from "bun:test";
import type { Thread, ThreadTurn, TurnUsage } from "@scuttle/contracts";
import { ActivityId, ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import {
  compactBudgetTokens,
  decideAutoRollover,
  decideOverflowRecovery,
  isContextOverflowError,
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

  it("resets once the latest call fills 80% of the window", () => {
    expect(decideAutoRollover(thread({ lastUsage: usage(160_000) }), twoTurns)).toEqual({
      kind: "rollover",
      usedTokens: 161_000,
      budgetTokens: 160_000,
    });
  });

  it("skips under the budget", () => {
    expect(decideAutoRollover(thread({ lastUsage: usage(100_000) }), twoTurns)).toMatchObject({
      reason: "under-budget",
    });
  });

  it("honors a thread's compact-at budget below the window's 80% cap", () => {
    expect(
      decideAutoRollover(thread({ lastUsage: usage(100_000), compactAtTokens: 90_000 }), twoTurns),
    ).toMatchObject({ kind: "rollover", budgetTokens: 90_000 });
  });

  it("caps a 400K budget at 80% of a 200K window instead of turning compaction off", () => {
    const configured = thread({ lastUsage: usage(170_000), compactAtTokens: 400_000 });
    expect(compactBudgetTokens(configured, twoTurns)).toBe(160_000);
    expect(decideAutoRollover(configured, twoTurns)).toMatchObject({
      kind: "rollover",
      budgetTokens: 160_000,
    });
    const fullWindow = thread({ lastUsage: usage(199_000), compactAtTokens: 200_000 });
    expect(decideAutoRollover(fullWindow, twoTurns)).toMatchObject({ kind: "rollover" });
  });

  it("caps a 400K budget at 80% of a 128K window", () => {
    const small = thread({
      modelSelection: { ...thread().modelSelection, model: "qwen3-coder" },
      compactAtTokens: 400_000,
      lastUsage: { inputTokens: 103_000, outputTokens: 500, contextWindowTokens: 128_000 },
    });
    expect(compactBudgetTokens(small, twoTurns)).toBe(102_400);
    expect(decideAutoRollover(small, twoTurns)).toMatchObject({
      kind: "rollover",
      budgetTokens: 102_400,
    });
  });

  it("estimates occupancy from the epoch's turns when the provider reports no usage", () => {
    const vllm = thread({
      modelSelection: { ...thread().modelSelection, model: "qwen3-coder" },
    });
    const toolOutput = "x".repeat(200_000);
    const heavy = [
      turn(1, {
        modelSelection: vllm.modelSelection,
        usage: { inputTokens: 0, outputTokens: 0, contextWindowTokens: 128_000 },
        activities: [
          {
            id: ActivityId.make("a-1"),
            turnId: TurnId.make("turn-1"),
            threadId: ThreadId.make("thread-1"),
            kind: "command",
            label: "Ran cat big.log",
            activeLabel: "Running cat big.log",
            detail: toolOutput,
            status: "completed",
            startedAt: "2026-12-01T00:00:00Z",
          },
          {
            id: ActivityId.make("a-2"),
            turnId: TurnId.make("turn-1"),
            threadId: ThreadId.make("thread-1"),
            kind: "command",
            label: "Ran cat big2.log",
            activeLabel: "Running cat big2.log",
            detail: toolOutput,
            status: "completed",
            startedAt: "2026-12-01T00:00:00Z",
          },
        ],
      }),
    ];
    expect(decideAutoRollover(vllm, heavy)).toMatchObject({
      kind: "rollover",
      budgetTokens: 102_400,
    });
    expect(decideAutoRollover(vllm, [turn(1)])).toMatchObject({ reason: "under-budget" });
  });

  it("resets after one heavy turn that already filled the budget", () => {
    const oneTurn = [turn(1, { usage: usage(170_000) })];
    expect(decideAutoRollover(thread({ lastUsage: usage(170_000) }), oneTurn)).toMatchObject({
      kind: "rollover",
    });
  });

  it("waits for a completed, visible turn in the current epoch", () => {
    const fresh = [turn(0, { sessionEpoch: 1 }), turn(2, { status: "failed" })];
    expect(decideAutoRollover(thread({ lastUsage: usage(170_000) }), fresh)).toMatchObject({
      reason: "no-completed-turn",
    });
    const hidden = [turn(2, { origin: "bounce" })];
    expect(decideAutoRollover(thread({ lastUsage: usage(170_000) }), hidden)).toMatchObject({
      reason: "no-completed-turn",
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

  it("still resets when the epoch's first turn was already near the budget", () => {
    const heavy = [turn(1, { usage: usage(150_000) }), turn(2)];
    expect(decideAutoRollover(thread({ lastUsage: usage(170_000) }), heavy)).toMatchObject({
      kind: "rollover",
    });
  });
});

describe("isContextOverflowError", () => {
  it("recognizes provider context-length errors", () => {
    for (const message of [
      "Error: context_length_exceeded",
      "This model's maximum context length is 131072 tokens. However, you requested 140000 tokens",
      "Prompt is too long: 210000 tokens > 200000 maximum",
      "input length 140000 exceeds the context window",
      "Input length exceeds model's context window",
      "Too many tokens in request",
      "The request exceeds the model's context window of 128000 tokens",
    ])
      expect(isContextOverflowError(message)).toBe(true);
  });

  it("ignores unrelated failures", () => {
    for (const message of [
      "rate limit exceeded",
      "Turn exceeded the 30 minute time limit",
      "fetch failed",
      "Provider offline",
    ])
      expect(isContextOverflowError(message)).toBe(false);
  });
});

describe("decideOverflowRecovery", () => {
  const overflow = (index: number, epoch = 2) =>
    turn(index, { sessionEpoch: epoch, status: "failed", error: "prompt is too long" });

  it("compacts and retries when an epoch with completed turns overflows", () => {
    const failed = overflow(3);
    expect(decideOverflowRecovery(thread(), [turn(1), turn(2), failed], failed)).toBe(true);
  });

  it("does not retry an overflow on the first turn of an epoch", () => {
    const failed = overflow(3, 3);
    expect(
      decideOverflowRecovery(thread({ sessionEpoch: 3 }), [turn(1), turn(2), failed], failed),
    ).toBe(false);
  });

  it("does not retry other failures or an epoch the thread already left", () => {
    const other = turn(3, { status: "failed", error: "fetch failed" });
    expect(decideOverflowRecovery(thread(), [turn(1), other], other)).toBe(false);
    const stale = overflow(3);
    expect(decideOverflowRecovery(thread({ sessionEpoch: 3 }), [turn(1), stale], stale)).toBe(
      false,
    );
  });
});
