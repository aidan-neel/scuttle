import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { carryContextWindow } from "../../src/services/turnCost.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { removeDir } from "../support/removeDir.ts";

const callEnd = (
  input: number,
  cacheRead: number,
  output: number,
  parent: string | null = null,
) => ({
  type: "stream_event",
  parent_tool_use_id: parent,
  event: {
    type: "message_delta",
    usage: { input_tokens: input, cache_read_input_tokens: cacheRead, output_tokens: output },
  },
});

const callStart = (input: number, cacheRead: number, cacheWrite: number) => ({
  type: "stream_event",
  parent_tool_use_id: null,
  event: {
    type: "message_start",
    message: {
      usage: {
        input_tokens: input,
        cache_read_input_tokens: cacheRead,
        cache_creation_input_tokens: cacheWrite,
        output_tokens: 1,
      },
    },
  },
});

const result = {
  type: "result",
  session_id: "sess-usage",
  is_error: false,
  result: "done",
  usage: { input_tokens: 5, cache_read_input_tokens: 600, output_tokens: 70, iterations: [] },
  modelUsage: { "claude-sonnet-5-5": { contextWindow: 1_000_000 } },
};

describe("claudeAdapter per-call usage", () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    while (tempDirs.length > 0) removeDir(tempDirs.pop()!);
  });

  const runFake = async (lines: ReadonlyArray<unknown>, abortOnUsage = false) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-usage-"));
    tempDirs.push(dir);
    const binary = writeFakeScript(
      dir,
      "fake-claude",
      `const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", () => {
  for (const line of ${JSON.stringify(lines)}) process.stdout.write(JSON.stringify(line) + "\\n");
});`,
    );
    const events: HarnessEvent[] = [];
    const controller = new AbortController();
    const outcome = await claudeAdapter.runTurn({
      config: makeClaudeConfig(binary),
      cwd: dir,
      prompt: "Use a tool",
      model: "claude-sonnet-5-5",
      runtimeMode: "auto",
      interactionMode: "default",
      signal: controller.signal,
      emit: (event) => {
        events.push(event);
        if (abortOnUsage && event.kind === "usage") controller.abort();
      },
    });
    const usage = events.flatMap((e) => (e.kind === "usage" ? [e.usage] : []));
    return { outcome, usage };
  };

  it("reports each main-thread API call while the turn runs, skipping subagent calls", async () => {
    const { usage } = await runFake([
      callEnd(2, 100, 20),
      callEnd(9, 9_000, 900, "toolu_subagent"),
      callEnd(3, 500, 50),
      result,
    ]);
    expect(usage.slice(0, 2)).toEqual([
      { inputTokens: 2, outputTokens: 20, cacheReadTokens: 100 },
      { inputTokens: 3, outputTokens: 50, cacheReadTokens: 500 },
    ]);
  });

  it("settles on the last call's usage, not the turn total, when the result lists no iterations", async () => {
    const { outcome } = await runFake([callEnd(2, 100, 20), callEnd(3, 500, 50), result]);
    expect(outcome.usage).toEqual({
      inputTokens: 3,
      outputTokens: 50,
      cacheReadTokens: 500,
      contextWindowTokens: 1_000_000,
    });
    expect(outcome.turnTotals).toEqual({ inputTokens: 5, outputTokens: 70, cacheReadTokens: 600 });
  });

  it("counts a call's input from its start when the turn is interrupted before the call ends", async () => {
    const { outcome } = await runFake([callStart(4, 20_000, 3_000)], true);
    expect(outcome.interrupted).toBe(true);
    expect(outcome.turnTotals).toEqual({
      inputTokens: 4,
      outputTokens: 1,
      cacheReadTokens: 20_000,
      cacheCreationTokens: 3_000,
    });
  });

  it("replaces a call's start usage with its end usage instead of adding both", async () => {
    const { outcome } = await runFake([
      callStart(2, 100, 0),
      callEnd(2, 100, 20),
      callStart(3, 500, 0),
      callEnd(3, 500, 50),
      { ...result, usage: undefined },
    ]);
    expect(outcome.turnTotals).toEqual({ inputTokens: 5, outputTokens: 70, cacheReadTokens: 600 });
  });

  it("keeps the latest cumulative output count when message deltas omit input usage", async () => {
    const outputDelta = (output_tokens: number) => ({
      type: "stream_event",
      event: { type: "message_delta", usage: { output_tokens } },
    });
    const { outcome } = await runFake([
      callStart(4, 20_000, 3_000),
      outputDelta(20),
      outputDelta(50),
      { ...result, usage: undefined },
    ]);

    expect(outcome.turnTotals).toEqual({
      inputTokens: 4,
      outputTokens: 50,
      cacheReadTokens: 20_000,
      cacheCreationTokens: 3_000,
    });
  });

  it("takes the first-request context from the main thread, not a subagent call", async () => {
    const subagentStart = { ...callStart(9, 90_000, 0), parent_tool_use_id: "toolu_subagent" };
    const { outcome } = await runFake([subagentStart, callStart(2, 30_000, 4_000), result]);
    expect(outcome.usage?.startContextTokens).toBe(34_002);
  });

  it("records a tool turn's first-request context beside its last request and summed totals", async () => {
    const request = (input: number, cacheRead: number, cacheWrite: number, output: number) => ({
      input_tokens: input,
      cache_read_input_tokens: cacheRead,
      cache_creation_input_tokens: cacheWrite,
      output_tokens: output,
    });
    const delta = (usage: ReturnType<typeof request>) => ({
      type: "stream_event",
      parent_tool_use_id: null,
      event: { type: "message_delta", usage },
    });
    const lastRequest = request(2, 45_717, 16_084, 107);
    const { outcome } = await runFake([
      callStart(2, 24_975, 20_742),
      delta(request(2, 24_975, 20_742, 91)),
      callStart(2, 45_717, 16_084),
      delta(lastRequest),
      {
        ...result,
        usage: { ...request(4, 70_692, 36_826, 198), iterations: [lastRequest] },
      },
    ]);

    expect(outcome.usage).toEqual({
      inputTokens: 2,
      outputTokens: 107,
      cacheReadTokens: 45_717,
      cacheCreationTokens: 16_084,
      contextWindowTokens: 1_000_000,
      startContextTokens: 45_719,
    });
    expect(outcome.turnTotals).toEqual({
      inputTokens: 4,
      outputTokens: 198,
      cacheReadTokens: 70_692,
      cacheCreationTokens: 36_826,
    });
  });

  it("keeps the summed totals of finished calls when the turn is interrupted", async () => {
    const { outcome } = await runFake([callEnd(2, 100, 20)], true);
    expect(outcome.interrupted).toBe(true);
    expect(outcome.turnTotals).toEqual({ inputTokens: 2, outputTokens: 20, cacheReadTokens: 100 });
  });
});

describe("carryContextWindow", () => {
  const call = { inputTokens: 1, outputTokens: 2 };

  it("keeps the thread's known window when a mid-run report has none", () => {
    expect(carryContextWindow(call, { ...call, contextWindowTokens: 1_000_000 })).toEqual({
      ...call,
      contextWindowTokens: 1_000_000,
    });
  });

  it("prefers the reported window and invents none for a first turn", () => {
    const reported = { ...call, contextWindowTokens: 200_000 };
    expect(carryContextWindow(reported, { ...call, contextWindowTokens: 1_000_000 })).toEqual(
      reported,
    );
    expect(carryContextWindow(call, undefined)).toEqual(call);
  });
});
