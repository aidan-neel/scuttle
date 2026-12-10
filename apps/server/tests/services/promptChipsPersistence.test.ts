import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { PromptChipSpan, SendTurnInput } from "@scuttle/contracts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { listQueuedTurnsByThread } from "../../src/services/threadQueueStore.ts";
import { makeQueueHarness, type QueueHarness } from "../support/queueHarness.ts";

const PROMPT = "see [Snippet: Pasted text 1] now";
const SNIPPET: PromptChipSpan = {
  start: 4,
  end: 28,
  chip: { kind: "snippet", attachment: 0, lineCount: 2 },
};
const PLAN: PromptChipSpan = {
  start: 28,
  end: 28,
  chip: { kind: "command", command: "plan", label: "/plan" },
};
const MISSING_IMAGE: PromptChipSpan = {
  start: 32,
  end: 32,
  chip: { kind: "image", attachment: 4 },
};
const INPUT: SendTurnInput = {
  prompt: PROMPT,
  attachments: [{ name: "Pasted text 1", content: "one\ntwo", mimeType: "text/plain" }],
  promptChips: [SNIPPET, PLAN, MISSING_IMAGE],
};

const runUntilStopped = (input: HarnessTurnInput) =>
  new Promise<HarnessTurnResult>((resolve) => {
    input.signal.addEventListener("abort", () => resolve({ interrupted: true }));
  });

describe("prompt chips on a sent message", () => {
  let env: QueueHarness;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  beforeEach(async () => {
    env = await makeQueueHarness();
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(runUntilStopped);
  });
  afterEach(async () => {
    await env.dispose();
    spy.mockRestore();
  });

  it("stores the valid chips on the turn and drops one naming a missing attachment", async () => {
    const turn = await env.run(env.threads.sendTurn(env.thread.id, INPUT));
    expect(turn.promptChips).toEqual([SNIPPET, PLAN]);
    expect((await env.turns())[0]?.promptChips).toEqual([SNIPPET, PLAN]);
  });

  it("keeps the chips while the message waits on the queue", async () => {
    await env.run(env.threads.sendTurn(env.thread.id, { prompt: "First ask" }));
    const sent = await env.run(
      env.threads.dispatchTurn(env.thread.id, { ...INPUT, promptChips: [SNIPPET], mode: "queue" }),
    );
    expect(sent.kind).toBe("queued");
    expect(listQueuedTurnsByThread(env.db, env.thread.id)[0]?.promptChips).toEqual([SNIPPET]);
  });
});
