import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import { readTurnById } from "../../src/services/threadStore.ts";
import { removeDir } from "../support/removeDir.ts";
import {
  insertRunningTurn,
  makeDb,
  MODEL,
  runFakeClaudeTurn,
  turnId,
} from "../support/turnCostHarness.ts";

const LOST = "API Error: Connection lost mid-response. The response above may be incomplete.";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

const runTurnPrinting = async (
  lines: ReadonlyArray<unknown>,
  options: { readonly exits?: boolean } = {},
) => {
  const dir = mkdtempSync(join(tmpdir(), "scuttle-connection-lost-"));
  dirs.push(dir);
  const db = makeDb("s1", dir);
  insertRunningTurn(db, {});
  await runFakeClaudeTurn({ db, dir, turnId, lines, ...options });
  return readTurnById(db, turnId, {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: MODEL,
  });
};

const frame = (type: string, rest: Record<string, unknown>) => ({
  type,
  session_id: "s1",
  parent_tool_use_id: null,
  ...rest,
});

const messageStart = frame("stream_event", {
  event: { type: "message_start", message: { model: MODEL, content: [] } },
});

const streamedText = (text: string) =>
  frame("stream_event", {
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  });

const finishedTool = [
  messageStart,
  frame("assistant", {
    message: {
      model: MODEL,
      content: [{ type: "tool_use", id: "tool-1", name: "Bash", input: { command: "ls" } }],
    },
  }),
  frame("user", {
    message: { content: [{ type: "tool_result", tool_use_id: "tool-1", content: "app.txt" }] },
  }),
];

const connectionLost = (stopReason: string, parent: string | null = null) =>
  frame("assistant", {
    parent_tool_use_id: parent,
    message: {
      model: "<synthetic>",
      stop_reason: stopReason,
      content: [{ type: "text", text: LOST }],
    },
    error: "server_error",
    is_api_error_message: true,
    api_error: "connection_failed",
  });

const failedResult = frame("result", { subtype: "success", is_error: true, result: LOST });

describe("a Claude turn that loses its connection", () => {
  it("shows only the model's words when Claude Code recovers and carries on", async () => {
    const turn = await runTurnPrinting([
      ...finishedTool,
      connectionLost("tool_use"),
      messageStart,
      streamedText("The folder has one file."),
      frame("result", { is_error: false, result: "The folder has one file." }),
    ]);

    expect(turn).toMatchObject({
      status: "completed",
      assistantMessage: "The folder has one file.",
    });
  });

  it("fails with the error, not a reply, when nothing had streamed", async () => {
    const turn = await runTurnPrinting([
      ...finishedTool,
      connectionLost("stop_sequence"),
      failedResult,
    ]);

    expect(turn).toMatchObject({ status: "failed", error: LOST, assistantMessage: "" });
    expect(turn?.activities.map((step) => step.status)).toEqual(["completed"]);
  });

  it("fails and keeps the partial reply", async () => {
    const turn = await runTurnPrinting([
      ...finishedTool,
      messageStart,
      streamedText("The folder has"),
      connectionLost("stop_sequence"),
      failedResult,
    ]);

    expect(turn).toMatchObject({
      status: "failed",
      error: LOST,
      assistantMessage: "The folder has",
    });
  });

  it("fails when Claude Code exits on the error without a result", async () => {
    const turn = await runTurnPrinting(
      [messageStart, streamedText("The folder has"), connectionLost("stop_sequence")],
      { exits: true },
    );

    expect(turn).toMatchObject({
      status: "failed",
      error: LOST,
      assistantMessage: "The folder has",
    });
  });

  it("completes when only a subagent lost its connection", async () => {
    const turn = await runTurnPrinting([
      ...finishedTool,
      connectionLost("stop_sequence", "tool-1"),
      frame("result", { is_error: false, result: "Done." }),
    ]);

    expect(turn).toMatchObject({ status: "completed", assistantMessage: "Done." });
  });
});
