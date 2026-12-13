import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTurnChildren } from "../../src/services/turnQueries.ts";
import {
  insertRunningTurn,
  makeDb,
  runFakeClaudeTurn,
  turnId,
} from "../support/turnCostHarness.ts";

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
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
