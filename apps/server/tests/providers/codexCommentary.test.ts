import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import { codexAdapter } from "../../src/providers/codexAdapter.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { writeFakeScript } from "../support/fakeProvider.ts";
import { removeDir } from "../support/removeDir.ts";

const message = (id: string, text: string, phase?: string | null) => {
  const item = { id, type: "agentMessage", ...(phase === undefined ? {} : { phase }) };
  return [
    { method: "item/started", params: { item: { ...item, text: "" } } },
    { method: "item/agentMessage/delta", params: { itemId: id, delta: text } },
    { method: "item/completed", params: { item: { ...item, text } } },
  ];
};

const command = (id: string) => [
  { method: "item/started", params: { item: { id, type: "commandExecution", command: "ls" } } },
  {
    method: "item/completed",
    params: { item: { id, type: "commandExecution", command: "ls", status: "completed" } },
  },
];

describe("codexAdapter commentary", () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    while (tempDirs.length > 0) removeDir(tempDirs.pop()!);
  });

  const runTurn = async (notifications: ReadonlyArray<unknown>) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-codex-commentary-"));
    tempDirs.push(dir);
    const binaryPath = writeFakeScript(
      dir,
      "fake-codex",
      `const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\\n");
const results = {
  initialize: {},
  "thread/start": { thread: { id: "thread-1" } },
  "turn/start": { turn: { id: "turn-1" } },
};
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  send({ id: msg.id, result: results[msg.method] ?? {} });
  if (msg.method !== "turn/start") return;
  for (const notification of ${JSON.stringify(notifications)}) send(notification);
  send({ method: "turn/completed", params: { turn: { id: "turn-1", status: "completed" } } });
});`,
    );
    const events: HarnessEvent[] = [];
    const result = await codexAdapter.runTurn({
      config: {
        id: ProviderId.make("codex"),
        kind: "codex",
        name: "Codex",
        enabled: true,
        binaryPath,
        launchArgs: "",
      },
      // Windows can keep the child working directory locked through fixture cleanup.
      cwd: NodeOS.tmpdir(),
      prompt: "Go",
      model: "gpt-6.2-sol",
      runtimeMode: "full-access",
      interactionMode: "default",
      signal: new AbortController().signal,
      emit: (event) => events.push(event),
    });
    const textOf = (kind: "assistant.delta" | "thinking.delta") =>
      events.map((e) => (e.kind === kind ? e.text : "")).join("");
    return {
      ...(result.usage ? { usage: result.usage, events } : {}),
      finalText: result.finalText,
      assistant: textOf("assistant.delta"),
      thinking: textOf("thinking.delta"),
      replaced: events.some((e) => e.kind === "assistant.replace"),
    };
  };

  it("keeps the initial prompt across calls and counts tool text without image data", async () => {
    const usage = (inputTokens: number, cachedInputTokens: number) => ({
      method: "thread/tokenUsage/updated",
      params: { tokenUsage: { last: { inputTokens, cachedInputTokens, outputTokens: 50 } } },
    });
    const item = { id: "m", type: "mcpToolCall", tool: "read" };
    const turn = await runTurn([
      usage(20_000, 10_000),
      { method: "item/started", params: { item } },
      {
        method: "item/completed",
        params: {
          item: {
            ...item,
            result: {
              content: [
                { type: "text", text: "line" },
                { type: "image", data: "abc" },
              ],
            },
          },
        },
      },
      usage(171_000, 170_000),
      ...message("m1", "Done.", "final_answer"),
    ]);
    expect(turn.usage).toMatchObject({
      inputTokens: 1_000,
      cacheReadTokens: 170_000,
      startContextTokens: 20_000,
    });
    expect(turn.events?.find((event) => event.kind === "activity.updated")).toMatchObject({
      resultChars: 4,
    });
  });

  it("keeps pre-tool narration out of the reply and shows it as thinking", async () => {
    const turn = await runTurn([
      ...message("m1", "I'll check the config.", "commentary"),
      ...command("c1"),
      ...message("m2", "Now the tests.", "commentary"),
      ...message("m3", "All green.", "final_answer"),
    ]);
    expect(turn).toEqual({
      finalText: "All green.",
      assistant: "All green.",
      thinking: "I'll check the config.\n\nNow the tests.",
      replaced: false,
    });
  });

  it("keeps the final answer when commentary follows it", async () => {
    const turn = await runTurn([
      ...message("m1", "All green.", "final_answer"),
      ...message("m2", "Cleaning up.", "commentary"),
    ]);
    expect(turn.finalText).toBe("All green.");
    expect(turn.assistant).toBe("All green.");
  });

  it.each([
    ["untagged", undefined],
    ["null", null],
    ["partial_answer", "partial_answer"],
  ] as const)("keeps %s text in the reply", async (_name, phase) => {
    const turn = await runTurn([
      ...message("m1", "First.", phase),
      ...message("m2", "Second.", phase),
    ]);
    expect(turn.assistant).toBe("First.\n\nSecond.");
    expect(turn.finalText).toBe("Second.");
    expect(turn.thinking).toBe("");
  });

  it("skips commentary that arrives only as a completed item", async () => {
    const [, , completed] = message("m1", "Looking around.", "commentary");
    const turn = await runTurn([completed, ...message("m2", "Done.", "final_answer")]);
    expect(turn).toMatchObject({ finalText: "Done.", assistant: "Done.", replaced: false });
  });

  it("falls back to the last commentary when the turn ends without an answer", async () => {
    const turn = await runTurn([
      ...message("m1", "Starting.", "commentary"),
      ...message("m2", "Nothing to change.", "commentary"),
    ]);
    expect(turn).toMatchObject({ finalText: "Nothing to change.", assistant: "" });
  });
});
