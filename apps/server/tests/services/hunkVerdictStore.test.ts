import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import {
  computeHunkContentHash,
  upsertHunkVerdict,
  listHunkVerdicts,
  deleteHunkVerdict,
  clearHunkVerdicts,
} from "../../src/services/review/hunkVerdictStore.ts";

const contentHash = computeHunkContentHash("a", ["@@ -1 +1 @@", "-old", "+new"]);
const input = { threadId: "t", filePath: "a", contentHash, verdict: "accept" };

test("rebasing preserves verdict keys while changing edits or paths invalidates them", () => {
  expect(computeHunkContentHash("a", ["@@ -50 +50 @@", " context", "-old\r", "+new\r"])).toBe(
    contentHash,
  );
  expect(computeHunkContentHash("b", ["-old", "+new"])).not.toBe(contentHash);
  expect(computeHunkContentHash("a", ["-old", "+new "])).not.toBe(contentHash);
});

test("upsert keeps identity and persists through SQLite reload", () => {
  using db = new Database(":memory:");
  expect(listHunkVerdicts(db, "t")).toEqual([]);
  const original = upsertHunkVerdict(db, input);
  const updated = upsertHunkVerdict(db, { ...input, verdict: "reject", comment: "fix" });
  expect(updated?.id).toEqual(original?.id);
  using reopened = Database.deserialize(db.serialize());
  expect(listHunkVerdicts(reopened, "t")).toEqual([
    expect.objectContaining({ ...input, id: original?.id, verdict: "reject", comment: "fix" }),
  ]);
});

test("delete and clear are scoped to the thread", () => {
  using db = new Database(":memory:");
  upsertHunkVerdict(db, input);
  upsertHunkVerdict(db, { ...input, threadId: "other" });
  upsertHunkVerdict(db, { ...input, filePath: "b" });
  expect(deleteHunkVerdict(db, "t", "a", contentHash)).toBe(1);
  expect(listHunkVerdicts(db, "t").map((row) => row.filePath)).toEqual(["b"]);
  expect(clearHunkVerdicts(db, "t")).toBe(1);
  expect(listHunkVerdicts(db, "other")).toHaveLength(1);
});
