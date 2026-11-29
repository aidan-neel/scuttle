import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { carryContextWindow } from "../../src/services/turnCost.ts";
import { makeClaudeConfig, writeFakeClaudeScript } from "./fakeClaude.ts";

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
    while (tempDirs.length > 0) NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  });

  const runFake = async (lines: ReadonlyArray<unknown>, abortOnUsage = false) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-usage-"));
    tempDirs.push(dir);
    const binary = writeFakeClaudeScript(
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
