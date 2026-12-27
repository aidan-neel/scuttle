import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ThreadStatus } from "@scuttle/contracts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { readTurnChildren } from "../../src/services/turnQueries.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import type { ActiveRun } from "../../src/services/turnRunner.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  insertRunningTurn,
  makeDb,
  runFakeClaudeTurn,
  threadId,
  turnId,
} from "../support/turnCostHarness.ts";
import { removeDir } from "../support/removeDir.ts";

const toolTurnLines = [
  {
    type: "assistant",
    message: {
      content: [
        { type: "tool_use", id: "toolu_read", name: "Read", input: { file_path: "/tmp/a.ts" } },
        { type: "tool_use", id: "toolu_grep", name: "Grep", input: { pattern: "settle" } },
      ],
    },
  },
  {
    type: "user",
    message: {
      content: [
        { type: "tool_result", tool_use_id: "toolu_read", content: "ok", is_error: false },
        { type: "tool_result", tool_use_id: "toolu_grep", content: "ok", is_error: false },
      ],
    },
  },
  { type: "result", is_error: false, result: "All checks passed." },
];

describe("turn settlement", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("does not mark a replacement turn idle after retrying a locked settlement", async () => {
    const dir = temp.make("scuttle-settle-retry-");
    const path = join(dir, "state.sqlite");
    using db = makeDb("s1", dir, path);
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA busy_timeout = 0");
    insertRunningTurn(db, {});

    using writer = new Database(path);
    spyOn(claudeAdapter, "runTurn").mockImplementationOnce(async () => {
      writer.run("BEGIN IMMEDIATE");
      return { finalText: "Done" };
    });
    const started = Promise.withResolvers<ActiveRun>();
    const done = runFakeClaudeTurn({
      db,
      dir,
      turnId,
      lines: [],
      onRun: started.resolve,
    });
    const run = await started.promise;
    const deadline = Date.now() + 3000;
    while (!run.settling && Date.now() < deadline) await Bun.sleep(5);
    expect(run.settling).toBe(true);
    run.superseded = true;
    const replacement: ThreadStatus = {
      kind: "running",
      startedAt: new Date().toISOString(),
      phase: "thinking",
    };
    writer
      .query("UPDATE threads SET status_json = ? WHERE id = ?")
      .run(JSON.stringify(replacement), threadId);
    writer.run("COMMIT");
    await done;

    expect(db.query("SELECT status FROM turns").get()).toEqual({ status: "completed" });
    expect(readThreadById(db, threadId)?.status).toEqual(replacement);
  });

  it("persists every activity with the settlement transaction", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scuttle-turn-settlement-"));
    const db = makeDb("s1", dir);
    try {
      insertRunningTurn(db, {});
      await runFakeClaudeTurn({ db, dir, turnId, lines: toolTurnLines });

      const { activities } = readTurnChildren(db, turnId);
      expect(activities).toHaveLength(2);
      expect(activities.map((item) => item.status)).toEqual(["completed", "completed"]);

      const turn = db
        .query<{ readonly status: string; readonly assistant_message: string }, [string]>(
          "SELECT status, assistant_message FROM turns WHERE id = ?",
        )
        .get(turnId);
      expect(turn?.status).toBe("completed");
      expect(turn?.assistant_message).toBe("All checks passed.");
    } finally {
      db.close();
      removeDir(dir);
    }
  });
});
