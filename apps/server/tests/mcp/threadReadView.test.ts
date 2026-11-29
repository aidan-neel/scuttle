import { describe, expect, it } from "bun:test";
import { AgentDelegationQuestion, ThreadTurn } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { buildThreadReadTurns } from "../../src/mcp/threadReadView.ts";

const turn = Schema.decodeUnknownSync(ThreadTurn)({
  id: "u1",
  threadId: "t1",
  userMessage: "x".repeat(300),
  assistantMessage: "Working through it.",
  thinkingText: "private",
  status: "completed",
  startedAt: "2026-11-29T00:00:00.000Z",
  completedAt: "2026-11-29T00:01:00.000Z",
  modelSelection: { providerId: "claude", providerKind: "claude", model: "m" },
  usage: { inputTokens: 1, outputTokens: 2 },
  activities: [
    {
      id: "a1",
      turnId: "u1",
      threadId: "t1",
      kind: "command",
      label: "Ran command",
      activeLabel: "Running command",
      detail: "d".repeat(500),
      status: "completed",
      startedAt: "2026-11-29T00:00:01.000Z",
    },
  ],
  approvals: [],
});

const question = (id: string, createdAt: string) =>
  Schema.decodeUnknownSync(AgentDelegationQuestion)({
    id,
    delegationId: "d1",
    childThreadId: "t1",
    parentThreadId: "p1",
    kind: "missing_context",
    question: "Which branch?",
    status: "answered",
    answer: "Use main.",
    bounceNumber: 1,
    createdAt,
    answeredAt: createdAt,
  });

const read = (compact: boolean, includeActivities: "none" | "summary" = "none") =>
  buildThreadReadTurns({
    turns: [turn],
    questions: [
      question("q1", "2026-11-29T00:00:30.000Z"),
      question("q2", "2026-11-29T00:05:00.000Z"),
    ],
    compact,
    includeActivities,
    finalReport: () => "FINAL",
  });

describe("buildThreadReadTurns", () => {
  it("keeps the worker's question and the answer in compact mode, on the turn that asked", () => {
    const [entry] = read(true);
    expect(entry).toMatchObject({
      assistantMessage: "FINAL",
      activityCount: 1,
      lastCallUsage: { inputTokens: 1, outputTokens: 2 },
      parentQuestions: [
        { kind: "missing_context", question: "Which branch?", answer: "Use main." },
      ],
    });
    expect(entry).not.toHaveProperty("activities");
    expect(entry).not.toHaveProperty("thinkingText");
    expect(entry?.userMessage).toHaveLength(280);
  });

  it("lists clipped activities in compact mode when a summary is asked for", () => {
    const [entry] = read(true, "summary");
    expect(entry).toMatchObject({ activities: [{ kind: "command", label: "Ran command" }] });
    expect(JSON.stringify(entry)).not.toContain("d".repeat(161));
  });

  it("returns full turns when not compact", () => {
    const [entry] = read(false);
    expect(entry).toMatchObject({ thinkingText: "private", parentQuestions: [{}] });
    expect(entry?.userMessage).toHaveLength(300);
  });
});
