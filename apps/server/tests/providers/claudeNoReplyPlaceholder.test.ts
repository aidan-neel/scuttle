import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import { readTurnById } from "../../src/services/threadStore.ts";
import { readTurnFinalReport } from "../../src/services/turnQueries.ts";
import {
  insertRunningTurn,
  makeDb,
  MODEL,
  runFakeClaudeTurn,
  turnId,
} from "../support/turnCostHarness.ts";
import { removeDir } from "../support/removeDir.ts";

const PLACEHOLDER = "No response requested.";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

const runTurnPrinting = async (lines: ReadonlyArray<unknown>) => {
  const dir = mkdtempSync(join(tmpdir(), "scuttle-no-reply-"));
  dirs.push(dir);
  const db = makeDb("s1", dir);
  insertRunningTurn(db, {});
  await runFakeClaudeTurn({ db, dir, turnId, lines });

  const turn = readTurnById(db, turnId, {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: MODEL,
  });
  return { ...turn, finalReport: readTurnFinalReport(db, turnId) };
};

const synthetic = (text: string) => ({
  type: "assistant",
  session_id: "s1",
  message: { model: "<synthetic>", content: [{ type: "text", text }] },
});

const streamed = (text: string) => ({
  type: "stream_event",
  session_id: "s1",
  event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
});

const modelReply = (text: string) => ({
  type: "assistant",
  session_id: "s1",
  message: { model: MODEL, content: [{ type: "text", text }] },
});

const result = (text: string) => ({
  type: "result",
  session_id: "s1",
  is_error: false,
  result: text,
});

describe("Claude's no-response placeholder", () => {
  it("completes the turn with no reply when the placeholder is all Claude says", async () => {
    const turn = await runTurnPrinting([synthetic(PLACEHOLDER), result(PLACEHOLDER)]);

    expect(turn).toMatchObject({ status: "completed", assistantMessage: "" });
  });

  it("leaves the placeholder out of the final report when text had streamed", async () => {
    const turn = await runTurnPrinting([
      streamed("Checking the build."),
      synthetic(PLACEHOLDER),
      result(PLACEHOLDER),
    ]);

    expect(turn).toMatchObject({ status: "completed", assistantMessage: "Checking the build." });
    expect(turn.finalReport).not.toBe(PLACEHOLDER);
  });

  it("keeps a real reply that Claude sent without streaming", async () => {
    const turn = await runTurnPrinting([result("The build passes.")]);

    expect(turn).toMatchObject({ status: "completed", assistantMessage: "The build passes." });
  });

  it("keeps a model reply whose text matches the placeholder", async () => {
    const turn = await runTurnPrinting([modelReply(PLACEHOLDER), result(PLACEHOLDER)]);

    expect(turn).toMatchObject({ status: "completed", assistantMessage: PLACEHOLDER });
  });

  it("keeps a non-streamed reply whose text matches the placeholder", async () => {
    const turn = await runTurnPrinting([result(PLACEHOLDER)]);

    expect(turn).toMatchObject({ status: "completed", assistantMessage: PLACEHOLDER });
  });
});
